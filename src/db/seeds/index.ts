// Module seed steps. Each must be idempotent. Register one line per module.
import { seedAuth } from "./auth";

export type SeedFn = (opts: { sample: boolean }) => Promise<void>;

export const moduleSeeds: SeedFn[] = [
  seedAuth,
];
