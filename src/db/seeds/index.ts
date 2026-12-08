// Module seed steps. Each must be idempotent. Register one line per module.
import { seedMail } from "./mail";

export type SeedFn = (opts: { sample: boolean }) => Promise<void>;

export const moduleSeeds: SeedFn[] = [seedMail];
