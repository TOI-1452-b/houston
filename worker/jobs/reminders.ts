// Owned by milestone "11 · Reminders". Background jobs for Reminders + notifications.
// `remindersJobs` only run while the Reminders module is on, so removing the widget stops
// reminder alerts; reminders stay and resume when it is added back. `notifyJobs` (digest,
// task/milestone reminders, urgent news) run while Reminders, Projects or News is on.
import type { Job } from "../types";
import { runReminderScheduler } from "../../src/server/reminders/service";
import { runScheduledNotifications } from "../../src/server/notify/scheduled";
import { processQueue } from "../../src/server/notify/queue";
import { pollUpdates } from "../../src/server/notify/telegram";

let pollPausedUntil = 0;

export const remindersJobs: Job[] = [
  {
    // Due reminders are enqueued, then the queue is flushed (batching, retries with backoff,
    // mail fallback, CallMeBot rate limit).
    name: "reminders:deliver",
    everySeconds: 20,
    run: async () => {
      const now = new Date();
      await runReminderScheduler(now);
      await processQueue(now);
    },
  },
  {
    // Long polling fallback when no webhook is set (e.g. local dev without https).
    name: "reminders:telegram-poll",
    everySeconds: 5,
    run: async () => {
      if (Date.now() < pollPausedUntil) return;
      try {
        await pollUpdates(25);
      } catch (e) {
        // Bad token / network: don't hammer the Bot API.
        pollPausedUntil = Date.now() + 60_000;
        throw e;
      }
    },
  },
];

export const notifyJobs: Job[] = [
  {
    // Morning digest nudge, task/milestone reminders and urgent news. Claiming rows makes it safe
    // to flush the queue here and in reminders:deliver at the same time.
    name: "notify:scheduled",
    everySeconds: 20,
    run: async () => {
      const now = new Date();
      await runScheduledNotifications(now);
      await processQueue(now);
    },
  },
];
