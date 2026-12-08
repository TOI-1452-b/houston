import { seedReading } from "./reading";
// Module seed steps. Each must be idempotent. Register one line per module.
export type SeedFn = (opts: { sample: boolean }) => Promise<void>;

export const moduleSeeds: SeedFn[] = [seedReading];
