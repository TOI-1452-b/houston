// Module seed steps. Each must be idempotent. Register one line per module.
export type SeedFn = (opts: { sample: boolean }) => Promise<void>;

export const moduleSeeds: SeedFn[] = [];

// Registered below so each module adds exactly one line.
import { seedProjects } from "./projects";
moduleSeeds.push(seedProjects);
