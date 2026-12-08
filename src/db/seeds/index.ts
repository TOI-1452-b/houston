// Module seed steps. Each must be idempotent. Register one line per module.
import { seedAnalytics } from "./analytics";
import { seedProjects } from "./projects";
import { seedNews } from "./news";

export type SeedFn = (opts: { sample: boolean }) => Promise<void>;

export const moduleSeeds: SeedFn[] = [seedAnalytics, seedProjects, seedNews];
