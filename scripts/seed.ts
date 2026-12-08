// Idempotent seed: default dashboard layout, urgency settings, generic sources and rules.
// `pnpm db:seed --sample` also adds sample projects/tasks/book (local dev only).
// Modules add their own seed steps in src/db/seeds/<module>.ts and register them below.
import { count } from "drizzle-orm";
import { db } from "../src/db";
import { projects, sources, tasks, milestones, urgencyRules, urgencySettings, books, readingPositions, readingGoals, activity } from "../src/db/schema";
import { ensureDefaultLayout } from "../src/server/dashboard";
import { moduleSeeds } from "../src/db/seeds";

try {
  process.loadEnvFile?.(".env");
} catch {}

const sample = process.argv.includes("--sample");

async function main() {
  await ensureDefaultLayout();

  await db
    .insert(urgencySettings)
    .values({
      id: 1,
      basePrompt:
        "Flag news as urgent if it needs action from me within 48 hours, affects software I run, or changes funding, regulation or deadlines for my projects. Ignore opinion pieces.",
      threshold: 80,
      model: "haiku",
      notifyMode: "push_90",
    })
    .onConflictDoNothing();

  if ((await db.select({ n: count() }).from(sources))[0].n === 0) {
    await db.insert(sources).values([
      { name: "Hacker News", url: "https://hnrss.org/frontpage", category: "tech", fetchIntervalMinutes: 15 },
      { name: "Y Combinator blog", url: "https://www.ycombinator.com/blog/rss/", category: "yc", fetchIntervalMinutes: 60 },
      { name: "TechCrunch", url: "https://techcrunch.com/feed/", category: "tech", fetchIntervalMinutes: 30 },
      { name: "BBC World", url: "https://feeds.bbci.co.uk/news/world/rss.xml", category: "world", fetchIntervalMinutes: 15 },
      { name: "Tagesschau", url: "https://www.tagesschau.de/index~rss2.xml", category: "world", fetchIntervalMinutes: 30 },
      { name: "arXiv cs.CL / cs.IR", url: "https://rss.arxiv.org/rss/cs.CL+cs.IR", category: "research", fetchIntervalMinutes: 1440 },
    ]);
  }

  if ((await db.select({ n: count() }).from(urgencyRules))[0].n === 0) {
    await db.insert(urgencyRules).values([
      { name: "My stack + security", matchTerms: "postgres, docker, next.js, CVE, vulnerability", weight: 2 },
      { name: "Deadlines for my ventures", matchTerms: "deadline, grant, funding call, applications open", weight: 1.6 },
      { name: "M&A and regulation", matchTerms: "merger, acquisition, takeover, EU, regulation, law, tax", weight: 1.3 },
      { name: "Markets, high impact only", matchTerms: "index, crash, rally", weight: 1 },
    ]);
  }

  if (sample && (await db.select({ n: count() }).from(projects))[0].n === 0) await seedSample();

  for (const s of moduleSeeds) await s({ sample });
  console.log(`seed done${sample ? " (with sample data)" : ""}`);
  process.exit(0);
}

async function seedSample() {
  const day = (d: number, h = 12) => {
    const x = new Date();
    x.setDate(x.getDate() + d);
    x.setHours(h, 0, 0, 0);
    return x;
  };
  const ps = await db
    .insert(projects)
    .values([
      { name: "Request Tracker", description: "Internal app for due diligence requests.", status: "at_risk", progress: 55, sort: 0 },
      { name: "Personal site", description: "Personal site and blog.", status: "building", progress: 70, sort: 1 },
      { name: "Trend Dashboard", description: "Lag score across papers and patents.", status: "building", progress: 40, sort: 2 },
      { name: "Venture Fund", description: "A fund for technical founders.", status: "planning", progress: 20, sort: 3 },
      { name: "Daily Digest", description: "Daily startup and industry digest.", status: "daily", progress: null, sort: 4 },
    ])
    .returning();
  const ms = await db
    .insert(milestones)
    .values(ps.map((p, i) => ({ projectId: p.id, name: ["Approval flow", "Blog launch", "Quality checks", "Fund thesis", "Digest 17:00"][i], targetDate: day(i + 2).toISOString().slice(0, 10) })))
    .returning();
  const titles = [
    ["Review request list for new deal", "Fix approval routing", "Export report", "Add audit log"],
    ["Write first blog note", "Set up RSS", "Design about page", "Add analytics", "Fix mobile nav", "Publish post"],
    ["Family dedup check", "Priority date check", "NPL matching", "Chart lag score", "Write methods", "Cohort check", "Plot trends"],
    ["Draft fund thesis", "List LP targets", "Legal structure", "Website copy", "Model fees", "Pitch outline", "Advisor list", "Budget", "Timeline"],
    ["Send digest"],
  ];
  const statuses = ["todo", "in_progress", "backlog", "done"] as const;
  const rows = ps.flatMap((p, i) =>
    titles[i].map((t, j) => ({
      projectId: p.id,
      milestoneId: ms[i].id,
      title: t,
      status: statuses[j % 4],
      position: j,
      priority: (["high", "medium", "low"] as const)[j % 3],
      dueAt: j === 0 ? day(0, 12 + i * 2) : day(j + 1),
      dueHasTime: j === 0,
      completedAt: statuses[j % 4] === "done" ? day(-(j % 6)) : null,
    })),
  );
  await db.insert(tasks).values(rows);
  await db.insert(activity).values(ps.map((p) => ({ projectId: p.id, text: `Project "${p.name}" created`, actor: "system" as const })));
  const [b] = await db.insert(books).values({ title: "Sample Book", author: "Sample Author", pages: 380, pinned: true, textStatus: "none" }).returning();
  await db.insert(readingPositions).values({ bookId: b.id, page: 142 });
  await db.insert(readingGoals).values({ bookId: b.id, finishBy: `${new Date().getFullYear()}-12-31` });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
