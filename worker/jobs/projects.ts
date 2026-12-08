// Owned by milestone "4 · Projects & tasks". Background jobs for Projects & tasks.
// Jobs only run while the module is active (checked by worker/index.ts).
import type { Job } from "../types";

export const projectsJobs: Job[] = [];
