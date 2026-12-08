// Owned by milestone "4 · Projects & tasks". Background jobs for Projects & tasks.
// Jobs only run while the module is active (checked by worker/index.ts).
import { refreshAllProjectStatuses } from "../../src/server/projects/service";
import { getActiveModules } from "../../src/server/dashboard";
import { runTaskNotifications } from "../../src/server/notify/tasks";
import { processQueue } from "../../src/server/notify/queue";
import type { Job } from "../types";

export const projectsJobs: Job[] = [
  {
    // At-risk rule (VITA-97): milestones pass their target date without any write, so re-check regularly.
    name: "projects.at-risk",
    everySeconds: 600,
    run: async () => void (await refreshAllProjectStatuses()),
  },
  {
    // Task notifications (VITA-117) belong to the Projects module (VITA-132: "Projects, tasks,
    // notifications"). While Reminders is on, its deliver job already runs them together with
    // reminder sends; this job covers the case where only Projects is on the dashboard.
    name: "projects.notifications",
    everySeconds: 20,
    run: async () => {
      if ((await getActiveModules()).has("reminders")) return;
      const now = new Date();
      await runTaskNotifications(now);
      await processQueue(now);
    },
  },
];
