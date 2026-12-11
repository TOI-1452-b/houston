// Scheduled notifications (VITA-117, trimmed Dec 2026): the morning digest nudge, reminders set
// on tasks and milestones, and urgent news. Runs in the worker every 20 s; the per-item `key`
// makes every send happen once. Reads tasks, milestones and news urgency read-only.
import { and, desc, eq, gt, gte, inArray, isNotNull, isNull, like, lte, ne, sql } from "drizzle-orm";
import { db } from "@/db";
import { itemScores, items, milestones, notifications, settings, tasks } from "@/db/schema";
import { getSetting, setSetting } from "@/lib/settings";
import { fmtDateInput } from "@/server/reminders/lib/time";
import { buildDigest, inDigestWindow, readDayCounts } from "./digest";
import { notify } from "./index";
import { DEAD_SETTING_KEYS, getNewsNotifyMode, getPrefs, getTimeZone } from "./prefs";

const taskLink = (t: { id: number; projectId: number | null }) => (t.projectId ? `/projects/${t.projectId}?task=${t.id}` : `/projects?task=${t.id}`);

/** Settings › News "Push for scores of 90 and up": lowest score pushed one by one; null = no pushes. */
export function newsPushMin(mode: string): number | null {
  return mode === "push_90" ? 90 : null;
}

/** The digest nudge for `now`, or null on a day with nothing on. Also used by "Send test". */
export async function digestFor(now: Date, tz: string) {
  return buildDigest(await readDayCounts(now, tz));
}

let cleaned = false;
/** A day that had nothing on when checked: re-checked every 10 minutes, not every 20 s. */
let emptyDigest: { key: string; at: number } | null = null;
/** Settings keys of the removed notification types (once per process). */
async function dropDeadSettings() {
  if (cleaned) return;
  cleaned = true;
  await db.delete(settings).where(inArray(settings.key, [...DEAD_SETTING_KEYS]));
}

export async function runScheduledNotifications(now = new Date()) {
  await dropDeadSettings();
  const prefs = await getPrefs();
  const tz = await getTimeZone();

  // Morning digest: a one-line nudge at the digest time, skipped on empty days. Sent even in
  // quiet hours (the user picked the time).
  if (prefs.matrix.digest !== "off" && inDigestWindow(now, tz, prefs.digestTime)) {
    const key = `digest:${fmtDateInput(now, tz)}`;
    // Cheap checks first: this runs every 20 s for two hours.
    const [already] = await db.select({ id: notifications.id }).from(notifications).where(like(notifications.key, `${key}:%`)).limit(1);
    const recentlyEmpty = emptyDigest?.key === key && now.getTime() - emptyDigest.at < 10 * 60000;
    if (!already && !recentlyEmpty) {
      const d = await digestFor(now, tz);
      if (d) await notify({ type: "digest", key, title: d.title, body: d.body ?? undefined, shortText: d.shortText, link: "/", urgent: true });
      else emptyDigest = { key, at: now.getTime() };
    }
  }

  // Reminders set on a task or milestone in the detail panel / MCP (VITA-99). Channel = the
  // "Reminders" row; quiet hours hold them (notify). 6 h look-back, the key makes it once.
  if (prefs.matrix.reminder !== "off") {
    const since = new Date(now.getTime() - 6 * 3600_000);
    const taskRem = await db
      .select({ id: tasks.id, title: tasks.title, reminder: tasks.reminder, dueAt: tasks.dueAt, projectId: tasks.projectId })
      .from(tasks)
      .where(and(ne(tasks.status, "done"), isNotNull(tasks.reminder), lte(tasks.reminder, now), gte(tasks.reminder, since)));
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

  // Urgent news: the news module decides what is urgent (item_scores.tier, mute rules, dismissals)
  // and when to tell (Settings › News › Notify). This only reads its decisions:
  // "push_90" pushes each new urgent item scoring 90+, "digest" sends one list a day at the
  // digest time with the urgent items of the last 24 h, "off" sends nothing.
  const nwKey = "notify.newsWatermark";
  const nw = await getSetting<string | null>(nwKey, null);
  if (prefs.matrix.urgent_news !== "off") {
    const mode = await getNewsNotifyMode();
    const urgent = (since: Date, minScore = 0) =>
      db
        .select({ id: items.id, title: items.title, score: itemScores.score })
        .from(itemScores)
        .innerJoin(items, eq(items.id, itemScores.itemId))
        .where(
          and(
            eq(itemScores.tier, "urgent"),
            isNull(itemScores.mutedBy),
            isNull(itemScores.dismissedAt),
            gt(itemScores.createdAt, since),
            gte(itemScores.score, minScore),
          ),
        )
        .orderBy(desc(itemScores.score))
        .limit(10);
    const pushMin = newsPushMin(mode);
    if (nw && pushMin !== null) {
      for (const h of await urgent(new Date(nw), pushMin))
        await notify({
          type: "urgent_news",
          key: `urgent_news:${h.id}`,
          title: h.title,
          body: `Score ${h.score}`,
          shortText: `Urgent news (score ${h.score})`,
          link: `/news?item=${h.id}`,
        });
    }
    if (mode === "digest" && inDigestWindow(now, tz, prefs.digestTime)) {
      const hits = await urgent(new Date(now.getTime() - 24 * 3600_000));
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
