// Owned by milestone "8 · Calendar". Background jobs for Calendar.
// Jobs only run while the module is active (checked by worker/index.ts).
import type { Job } from "../types";
import { runDueSyncs } from "../../src/server/calendar/sync";
import { processOutbox } from "../../src/server/calendar/outbox";
import { reconcileBlockers } from "../../src/server/calendar/blockers";

export const calendarJobs: Job[] = [
  // Polling per provider (Google/Microsoft 2 min, iCloud 5 min, Proton 15 min) + webhook / "Sync now" requests.
  { name: "calendar.sync", everySeconds: 10, run: () => runDueSyncs() },
  // Write-back to providers with retries.
  { name: "calendar.outbox", everySeconds: 10, run: async () => void (await processOutbox()) },
  // Safety net for busy blockers (also runs after every sync with changes).
  { name: "calendar.blockers", everySeconds: 600, run: () => reconcileBlockers() },
];
