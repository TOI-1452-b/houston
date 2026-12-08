// Owned by milestone "5 · Reading". Background jobs for Reading.
// Jobs only run while the module is active (checked by worker/index.ts).
import type { Job } from "../types";

export const readingJobs: Job[] = [];
