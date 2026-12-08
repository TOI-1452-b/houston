// Owned by milestone "9 · Mail". Background jobs for Mail.
// Jobs only run while the module is active (checked by worker/index.ts).
import type { Job } from "../types";

export const mailJobs: Job[] = [];
