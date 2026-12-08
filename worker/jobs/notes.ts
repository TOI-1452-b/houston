// Owned by milestone "10 · Notes". Background jobs for Notes.
// Jobs only run while the module is active (checked by worker/index.ts).
import type { Job } from "../types";

export const notesJobs: Job[] = [];
