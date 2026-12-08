// Module seed steps. Each must be idempotent. Register one line per module.
export type SeedFn = (opts: { sample: boolean }) => Promise<void>;

import { seedAnalytics } from "./analytics";

export const moduleSeeds: SeedFn[] = [seedAnalytics];
