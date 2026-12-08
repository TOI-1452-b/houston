// Owned by milestone "6 · Assistant & MCP". Background jobs for Assistant.
// Jobs only run while the module is active (checked by worker/index.ts).
import type { Job } from "../types";

export const assistantJobs: Job[] = [];
