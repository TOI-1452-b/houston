// Owned by milestone "3 · News & urgent". Background jobs for News & urgent.
// Jobs only run while the module is active (checked by worker/index.ts).
import type { Job } from "../types";

export const newsJobs: Job[] = [];
