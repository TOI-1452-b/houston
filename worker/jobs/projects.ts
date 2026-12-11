// Owned by milestone "4 · Projects & tasks". Background jobs for Projects & tasks.
// Jobs only run while the module is active (checked by worker/index.ts).
import { refreshAllProjectStatuses } from "../../src/server/projects/service";
import type { Job } from "../types";

export const projectsJobs: Job[] = [
  {
    // At-risk rule (VITA-97): milestones pass their target date without any write, so re-check regularly.
    name: "projects.at-risk",
    everySeconds: 600,
    run: async () => void (await refreshAllProjectStatuses()),
  },
];
