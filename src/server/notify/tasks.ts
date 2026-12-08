// Task/project/news notifications (VITA-117). Reads tasks, projects and news read-only;
// the only write is `completeTask` for the signed "Mark done" link and Telegram "Done",
// which goes through the Projects service.
import { and, desc, eq, gt, gte, inArray, isNotNull, lt, lte, ne, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { itemScores, items, milestones, projects, tasks, urgencySettings } from "@/db/schema";
import { getSetting, setSetting } from "@/lib/settings";
import { fmtTime, inQuietHours, parseHHMM, startOfLocalDay, zonedParts, fmtDateInput } from "@/server/reminders/lib/time";
import { notify } from "./index";
import { completeTask as completeTaskInService } from "@/server/projects/service";
import { getPrefs, getTimeZone } from "./prefs";

/**
 * Signed "Mark done" link and Telegram "Done": goes through the Projects service so positions,
 * completed_at, project status and the activity log (actor System) behave like a board move.
 */
export async function completeTask(id: number): Promise<"done" | "already" | "missing"> {
  const [t] = await db.select({ id: tasks.id, status: tasks.status }).from(tasks).where(eq(tasks.id, id));
  if (!t) return "missing";
  if (t.status === "done") return "already";
  await completeTaskInService(id, { actor: "system" });
  return "done";
}

const taskLink = (t: { id: number; projectId: number | null }) => (t.projectId ? `/projects/${t.projectId}?task=${t.id}` : `/projects?task=${t.id}`);

/** Lowest urgency score that is pushed one by one for an Assistant notify mode; null = no pushes. */
export function newsPushMin(mode: string): number | null {
  return mode === "push_90" ? 90 : null;
}

/** Digests go out in the two hours after the digest time (the key makes them once a day). */
function inDigestWindow(now: Date, tz: string, dt: { h: number; mi: number }) {
  const p = zonedParts(now, tz);
  const minutes = p.h * 60 + p.mi;
  const target = dt.h * 60 + dt.mi;
  return minutes >= target && minutes < target + 120;
}

export async function runTaskNotifications(now = new Date()) {
  const prefs = await getPrefs();
  const tz = await getTimeZone();
  const quiet = inQuietHours(now, tz, prefs.quietStart, prefs.quietEnd);
  const open = ne(tasks.status, "done");

  // Morning digest
  const dt = parseHHMM(prefs.digestTime);
  if (dt && prefs.matrix.digest !== "off") {
    if (inDigestWindow(now, tz, dt)) {
      const sod = startOfLocalDay(now, tz);
      const eod = startOfLocalDay(now, tz, 1);
      const rows = await db
        .select({ id: tasks.id, title: tasks.title, dueAt: tasks.dueAt, dueHasTime: tasks.dueHasTime, projectId: tasks.projectId, project: projects.name })
        .from(tasks)
        .leftJoin(projects, eq(projects.id, tasks.projectId))
        .where(and(open, isNotNull(tasks.dueAt), lt(tasks.dueAt, eod)))
        .orderBy(tasks.dueAt)
        .limit(50);
      const today = rows.filter((r) => r.dueAt! >= sod);
      const overdue = rows.filter((r) => r.dueAt! < sod);
      if (rows.length) {
        const line = (r: (typeof rows)[number]) => `• ${r.dueHasTime ? fmtTime(r.dueAt!, tz) + " " : ""}${r.title}${r.project ? ` (${r.project})` : ""}`;
        const summary = `${today.length} task${today.length === 1 ? "" : "s"} due today${overdue.length ? `, ${overdue.length} overdue` : ""}`;
        await notify({
          type: "digest",
          key: `digest:${fmtDateInput(now, tz)}`,
          title: summary,
          body: [...(today.length ? ["Today", ...today.map(line)] : []), ...(overdue.length ? ["Overdue", ...overdue.map(line)] : [])].join("\n"),
          shortText: summary,
          link: "/projects",
          urgent: true,
        });
      }
    }
  }

  // Due soon / overdue: skipped during quiet hours (they show up in the next digest).
  if (!quiet) {
    if (prefs.matrix.due_soon !== "off") {
      const horizon = new Date(now.getTime() + (prefs.leadMinutes + 5) * 60000); // 5-min look-ahead batches neighbours
      const soon = await db
        .select({ id: tasks.id, title: tasks.title, dueAt: tasks.dueAt, projectId: tasks.projectId })
        .from(tasks)
        .where(and(open, eq(tasks.dueHasTime, true), gt(tasks.dueAt, now), lte(tasks.dueAt, horizon)));
      for (const t of soon) {
        await notify({
          type: "due_soon",
          key: `due_soon:${t.id}:${t.dueAt!.toISOString()}`,
          title: t.title,
          body: `Due at ${fmtTime(t.dueAt!, tz)}`,
          shortText: `A task is due at ${fmtTime(t.dueAt!, tz)}`,
          link: taskLink(t),
          taskId: t.id,
          projectId: t.projectId ?? undefined,
          actions: [{ kind: "task", id: t.id }],
          urgent: true,
        });
      }
    }
    if (prefs.matrix.overdue !== "off") {
      const late = await db
        .select({ id: tasks.id, title: tasks.title, dueAt: tasks.dueAt, dueHasTime: tasks.dueHasTime, projectId: tasks.projectId })
        .from(tasks)
        .where(
          and(
            open,
            or(
              // Timed tasks: once, when the due time passes (2 h look-back survives short worker outages;
              // the key makes it once).
              and(eq(tasks.dueHasTime, true), lte(tasks.dueAt, now), gte(tasks.dueAt, new Date(now.getTime() - 2 * 3600_000))),
              // Date-only tasks: once, the day after the due date.
              and(eq(tasks.dueHasTime, false), gte(tasks.dueAt, startOfLocalDay(now, tz, -1)), lt(tasks.dueAt, startOfLocalDay(now, tz))),
            ),
          ),
        );
      for (const t of late) {
        const timed = t.dueHasTime;
        await notify({
          type: "overdue",
          key: `overdue:${t.id}:${t.dueAt!.toISOString()}`,
          title: t.title,
          body: timed ? `Was due at ${fmtTime(t.dueAt!, tz)}` : "Was due yesterday",
          shortText: "A task is overdue",
          link: taskLink(t),
          taskId: t.id,
          projectId: t.projectId ?? undefined,
          actions: [{ kind: "task", id: t.id }],
          urgent: true,
        });
      }
    }
  }

  // Reminders set on a task or milestone in the detail panel / MCP (VITA-99). Channel = the
  // "Reminders" default; quiet hours hold them (notify). 6 h look-back, the key makes it once.
  if (prefs.matrix.reminder !== "off") {
    const since = new Date(now.getTime() - 6 * 3600_000);
    const taskRem = await db
      .select({ id: tasks.id, title: tasks.title, reminder: tasks.reminder, dueAt: tasks.dueAt, projectId: tasks.projectId })
      .from(tasks)
      .where(and(open, isNotNull(tasks.reminder), lte(tasks.reminder, now), gte(tasks.reminder, since)));
    for (const t of taskRem)
      await notify({
        type: "reminder",
        key: `task_reminder:${t.id}:${t.reminder!.toISOString()}`,
        title: t.title,
        body: t.dueAt ? `Task reminder · due ${fmtDateInput(t.dueAt, tz)}` : "Task reminder",
        shortText: "Task reminder",
        link: taskLink(t),
        taskId: t.id,
        projectId: t.projectId ?? undefined,
        actions: [{ kind: "task", id: t.id }],
      });
    const msRem = await db
      .select({ id: milestones.id, name: milestones.name, reminder: milestones.reminder, projectId: milestones.projectId })
      .from(milestones)
      .where(and(sql`${milestones.completedAt} is null`, isNotNull(milestones.reminder), lte(milestones.reminder, now), gte(milestones.reminder, since)));
    for (const m of msRem)
      await notify({
        type: "reminder",
        key: `milestone_reminder:${m.id}:${m.reminder!.toISOString()}`,
        title: m.name,
        body: "Milestone reminder",
        shortText: "Milestone reminder",
        link: `/projects/${m.projectId}?ms=${m.id}`,
        projectId: m.projectId,
      });
  }

  // Project at risk: notify when a project switches to at_risk.
  const atRisk = await db.select({ id: projects.id, name: projects.name }).from(projects).where(eq(projects.status, "at_risk"));
  const seen = await getSetting<number[] | null>("notify.atRiskSeen", null);
  if (seen && prefs.matrix.project_at_risk !== "off") {
    for (const p of atRisk.filter((p) => !seen.includes(p.id))) {
      await notify({
        type: "project_at_risk",
        key: `project_at_risk:${p.id}:${fmtDateInput(now, tz)}`,
        title: p.name,
        body: "Switched to at risk.",
        shortText: "A project is at risk",
        link: `/projects/${p.id}`,
        projectId: p.id,
      });
    }
  }
  const ids = atRisk.map((p) => p.id).sort((a, b) => a - b);
  if (!seen || seen.join() !== ids.join()) await setSetting("notify.atRiskSeen", ids);

  // Tasks added by Claude (MCP) since the last run.
  const wmKey = "notify.claudeTaskWatermark";
  const wm = await getSetting<string | null>(wmKey, null);
  if (wm && prefs.matrix.task_by_claude !== "off") {
    const added = await db
      .select({ id: tasks.id, title: tasks.title, projectId: tasks.projectId, createdAt: tasks.createdAt })
      .from(tasks)
      .where(and(eq(tasks.createdBy, "claude_mcp"), gt(tasks.createdAt, new Date(wm))))
      .limit(20);
    for (const t of added)
      await notify({
        type: "task_by_claude",
        key: `task_by_claude:${t.id}`,
        title: t.title,
        body: "Added by Claude · MCP",
        shortText: "Claude added a task",
        link: taskLink(t),
        taskId: t.id,
        actions: [{ kind: "task", id: t.id }],
      });
  }
  if (!wm || Date.now() - new Date(wm).getTime() > 30000) await setSetting(wmKey, now.toISOString());

  // Urgent news (reuses the urgency engine's scores). Assistant › Urgency › Notify (VITA-104):
  // "push_90" pushes each new item scoring 90+, "digest" sends one list a day at the digest time
  // (items at or above the threshold in the last 24 h), "off" sends nothing.
  const nwKey = "notify.newsWatermark";
  const nw = await getSetting<string | null>(nwKey, null);
  if (prefs.matrix.urgent_news !== "off") {
    const [s] = await db.select({ threshold: urgencySettings.threshold, notifyMode: urgencySettings.notifyMode }).from(urgencySettings).limit(1);
    const mode = s?.notifyMode ?? "push_90";
    const threshold = s?.threshold ?? 80;
    const scored = (min: number, since: Date) =>
      db
        .select({ id: items.id, title: items.title, url: items.url, score: itemScores.score })
        .from(itemScores)
        .innerJoin(items, eq(items.id, itemScores.itemId))
        .where(and(gte(itemScores.score, min), gt(itemScores.createdAt, since), sql`${itemScores.dismissedAt} is null`))
        .orderBy(desc(itemScores.score))
        .limit(10);
    const pushMin = newsPushMin(mode);
    if (nw && pushMin !== null) {
      for (const h of await scored(pushMin, new Date(nw)))
        await notify({
          type: "urgent_news",
          key: `urgent_news:${h.id}`,
          title: h.title,
          body: `Score ${h.score}`,
          shortText: `Urgent news (score ${h.score})`,
          link: `/news?item=${h.id}`,
        });
    }
    if (mode === "digest" && dt && inDigestWindow(now, tz, dt)) {
      const hits = await scored(threshold, new Date(now.getTime() - 24 * 3600_000));
      if (hits.length) {
        const summary = `${hits.length} urgent news item${hits.length === 1 ? "" : "s"}`;
        await notify({
          type: "urgent_news",
          key: `urgent_news_digest:${fmtDateInput(now, tz)}`,
          title: summary,
          body: hits.map((h) => `• ${h.title} (${h.score})`).join("\n"),
          shortText: summary,
          link: "/news",
        });
      }
    }
  }
  if (!nw || Date.now() - new Date(nw).getTime() > 30000) await setSetting(nwKey, now.toISOString());
}

export async function tasksByIds(ids: number[]) {
  if (!ids.length) return [];
  return db.select({ id: tasks.id, title: tasks.title, status: tasks.status }).from(tasks).where(inArray(tasks.id, ids));
}
