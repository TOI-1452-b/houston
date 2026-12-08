// Owned by milestone "3 · News & urgent". Background jobs for News & urgent.
// Jobs only run while the module is active (checked by worker/index.ts).
import type { Job } from "../types";
import { cleanupOldItems, ingestDue } from "../../src/server/news/feeds";
import { scoreQueued } from "../../src/server/news/scoring";

let warnedDisabled = false;

export const newsJobs: Job[] = [
  {
    // Checks every minute which sources are due (per-source interval / backoff in `sources.next_fetch_at`).
    name: "news.fetch",
    everySeconds: 60,
    run: async () => {
      const results = await ingestDue();
      const added = results.reduce((n, r) => n + r.added, 0);
      if (results.length) console.log(`[news] fetched ${results.length} source(s), ${added} new item(s)`);
    },
  },
  {
    // New items are "queued" until they have a score row.
    name: "news.score",
    everySeconds: 60,
    run: async () => {
      const r = await scoreQueued();
      if (r.status === "disabled" && !warnedDisabled) {
        console.log("[news] urgency scoring disabled: no Anthropic API key (Settings)");
        warnedDisabled = true;
      }
      if (r.status !== "disabled") warnedDisabled = false;
    },
  },
  {
    name: "news.cleanup",
    everySeconds: 3600,
    run: async () => {
      const n = await cleanupOldItems();
      if (n) console.log(`[news] deleted ${n} item(s) older than 30 days`);
    },
  },
];
