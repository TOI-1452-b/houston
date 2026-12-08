// Owned by milestone "11 · Reminders". Background jobs for Reminders + notifications.
// Jobs only run while the module is active (checked by worker/index.ts), so removing the
// Reminders widget stops all sends; reminders stay and resume when it is added back.
import type { Job } from "../types";
import { runReminderScheduler } from "../../src/server/reminders/service";
import { runTaskNotifications } from "../../src/server/notify/tasks";
import { processQueue } from "../../src/server/notify/queue";
import { pollUpdates } from "../../src/server/notify/telegram";

let pollPausedUntil = 0;

export const remindersJobs: Job[] = [
  {
    // Due reminders + task notifications are enqueued, then the queue is flushed
    // (batching, retries with backoff, mail fallback, CallMeBot rate limit).
    name: "reminders:deliver",
    everySeconds: 20,
    run: async () => {
      const now = new Date();
      await runReminderScheduler(now);
      await runTaskNotifications(now);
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
