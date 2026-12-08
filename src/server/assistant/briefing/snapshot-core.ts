// Snapshot formatting per category (VITA-139). Pure and unit tested: only titles, times,
// names and numbers go to Claude, never mail bodies, note bodies or item summaries.
import type { BriefingCategory } from "./settings-core";

export type SnapshotSection = { category: BriefingCategory; title: string; lines: string[] };
export type Ctx = { tz: string; now: Date; lang: "en" | "de" };

const MAX_TITLE = 120;
export const clip = (s: string | null | undefined, n = MAX_TITLE) => {
  const t = (s ?? "").replace(/\s+/g, " ").trim();
  return t.length > n ? t.slice(0, n - 1) + "…" : t;
};

function when(ctx: Ctx, d: Date) {
  return new Intl.DateTimeFormat("en-GB", { timeZone: ctx.tz, weekday: "short", hour: "2-digit", minute: "2-digit" }).format(d);
}

/* News */
export type NewsData = { threshold: number; urgent: { title: string; score: number; reason: string | null; category: string }[] };
export function formatNews(d: NewsData): SnapshotSection {
  const lines = d.urgent.length
    ? d.urgent.map((u) => `${clip(u.title)} (score ${u.score}, ${u.category}${u.reason ? `; why: ${clip(u.reason, 100)}` : ""})`)
    : [`No news above the urgency threshold (${d.threshold}).`];
  return { category: "news", title: `Urgent news (score ≥ ${d.threshold})`, lines };
}

/* Projects */
export type TaskRow = { title: string; project: string | null; dueAt: Date | null; dueHasTime: boolean; priority: string };
export type ProjectsData = { overdue: TaskRow[]; dueToday: TaskRow[]; atRisk: string[] };
export function formatProjects(d: ProjectsData, ctx: Ctx): SnapshotSection {
  const t = (r: TaskRow) =>
    `${clip(r.title)}${r.project ? ` [${clip(r.project, 40)}]` : ""}${r.dueAt ? `, due ${r.dueHasTime ? when(ctx, r.dueAt) : when(ctx, r.dueAt).split(" ")[0]}` : ""}${r.priority === "high" ? ", high priority" : ""}`;
  const lines: string[] = [];
  lines.push(d.overdue.length ? `Overdue (${d.overdue.length}): ${d.overdue.slice(0, 6).map(t).join("; ")}` : "Nothing overdue.");
  lines.push(d.dueToday.length ? `Due today (${d.dueToday.length}): ${d.dueToday.slice(0, 6).map(t).join("; ")}` : "Nothing else due today.");
  if (d.atRisk.length) lines.push(`Projects at risk: ${d.atRisk.map((p) => clip(p, 40)).join(", ")}`);
  return { category: "projects", title: "Projects & tasks", lines };
}

/* Reading */
export type ReadingData = {
  book: { title: string; author: string | null; page: number; pages: number | null } | null;
  goal: { finishBy: string | null; pagesPerPeriod: number | null; period: string | null } | null;
  pagesToday: number;
  todayKey: string;
};
export function formatReading(d: ReadingData): SnapshotSection {
  if (!d.book) return { category: "reading", title: "Reading", lines: ["No book pinned."] };
  const b = d.book;
  const pct = b.pages ? Math.round((b.page / b.pages) * 100) : null;
  const lines = [`Reading "${clip(b.title, 80)}"${b.author ? ` by ${clip(b.author, 40)}` : ""}: page ${b.page}${b.pages ? ` of ${b.pages} (${pct}%)` : ""}.`];
  if (d.goal?.finishBy && b.pages) {
    const days = Math.max(1, Math.ceil((Date.parse(d.goal.finishBy) - Date.parse(d.todayKey)) / 86400000));
    const left = Math.max(0, b.pages - b.page);
    lines.push(`Goal: finish by ${d.goal.finishBy}; ${left} pages left, about ${Math.ceil(left / days)} pages per day.`);
  } else if (d.goal?.pagesPerPeriod) lines.push(`Goal: ${d.goal.pagesPerPeriod} pages per ${d.goal.period ?? "week"}.`);
  lines.push(`Pages read today: ${d.pagesToday}.`);
  return { category: "reading", title: "Reading", lines };
}

/* Assistant */
export type AssistantData = { callsToday: number; tools: string[] };
export function formatAssistant(d: AssistantData): SnapshotSection {
  return {
    category: "assistant",
    title: "Claude via MCP today",
    lines: [d.callsToday ? `${d.callsToday} MCP calls today; tools used: ${d.tools.slice(0, 8).join(", ")}.` : "No MCP calls today."],
  };
}

/**
 * Generic formatter for modules that register a provider (calendar, mail, reminders, notes):
 * they hand over short lines (titles/times/names only); this clips them.
 */
export function formatLines(category: BriefingCategory, title: string, lines: string[]): SnapshotSection {
  return { category, title, lines: lines.slice(0, 10).map((l) => clip(l, 200)) };
}

export function renderSnapshot(sections: SnapshotSection[]): string {
  if (!sections.length) return "No categories are enabled.";
  return sections.map((s) => `## ${s.title}\n${s.lines.map((l) => `- ${l}`).join("\n")}`).join("\n\n");
}
