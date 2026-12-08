// Module seed steps. Each must be idempotent. Register one line per module.
import { seedCalendar } from "./calendar";

export type SeedFn = (opts: { sample: boolean }) => Promise<void>;

export const moduleSeeds: SeedFn[] = [seedCalendar];
