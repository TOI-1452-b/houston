// Owned by "Agents" (VITA-154). Retries queued Hermes dispatches (429 / timeouts, with backoff and
// the same Idempotency-Key) and refreshes the status of running agent runs. No-op while Hermes is off.
import type { Job } from "../types";
import { processRuns } from "../../src/server/agents/service";

export const agentsJobs: Job[] = [
  {
    name: "agents.runs",
    everySeconds: 20,
    run: async () => {
      await processRuns();
    },
  },
];
