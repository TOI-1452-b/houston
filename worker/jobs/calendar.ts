// Owned by milestone "8 · Calendar". Background jobs for Calendar.
// Jobs only run while the module is active (checked by worker/index.ts).
import type { Job } from "../types";

export const calendarJobs: Job[] = [];
