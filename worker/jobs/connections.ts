// Owned by "Connections" (VITA-153). Keeps Google / Microsoft sign-ins alive and reminds before the
// Microsoft client secret expires. Runs while Calendar or Mail is active (worker/index.ts).
import type { Job } from "../types";
import { checkSecretExpiry, runConnectionChecks } from "../../src/server/connections";

export const connectionsJobs: Job[] = [
  // Refresh every connection's token every 6 h (sooner when a module saw an auth error):
  // a dead refresh token → "Needs reconnect" + notification.
  { name: "connections.check", everySeconds: 300, run: async () => void (await runConnectionChecks()) },
  // Microsoft client secret: reminder 30 days before it expires (notification key makes it one-time).
  { name: "connections.secretExpiry", everySeconds: 6 * 3600, run: async () => void (await checkSecretExpiry()) },
];
