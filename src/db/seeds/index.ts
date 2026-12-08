// Module seed steps. Each must be idempotent. Register one line per module.
import { seedNotes } from "./notes";

export type SeedFn = (opts: { sample: boolean }) => Promise<void>;

export const moduleSeeds: SeedFn[] = [seedNotes];
