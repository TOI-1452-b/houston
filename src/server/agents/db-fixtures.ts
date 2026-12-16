// Shared fixtures for the agents DB test suites (service.test.ts and team.db-cases.ts). Tests only.
import { inArray } from "drizzle-orm";
import { fakeHermes } from "./fake-hermes";

export const TEST_KEYS = {
  researcher: "researcher-key-00000000001",
  writer: "writer-key-000000000000001",
  "pm-bot": "pmbot-key-0000000000000001",
  ghost: "ghost-key-0000000000000001",
  stale: "stale-key-0000000000000001",
};

/** Gateway serving researcher, writer and pm-bot; "ghost" isn't served (404), "stale" has another key (401). */
export const gateway = (o: Parameters<typeof fakeHermes>[0] = {}) =>
  fakeHermes({
    profileKeys: { researcher: TEST_KEYS.researcher, writer: TEST_KEYS.writer, "pm-bot": TEST_KEYS["pm-bot"], stale: "the-real-stale-key-0000001" },
    servedProfiles: ["researcher", "writer", "pm-bot", "stale"],
    ...o,
  });

/**
 * Ends every run left over from an earlier case (fake Hermes run ids restart at run_1 in every fake,
 * so an old live run would otherwise pick up a new fake's state) and marks them notified.
 */
export async function settleAll(db: typeof import("@/db").db, schema: typeof import("@/db/schema")) {
  const now = new Date();
  await db
    .update(schema.agentRuns)
    .set({ status: "cancelled", finishedAt: now })
    .where(inArray(schema.agentRuns.status, ["queued", "running", "stopping", "waiting", "unknown"]));
  await db.update(schema.agentRuns).set({ notifiedAt: now, resultRecordedAt: now });
}
