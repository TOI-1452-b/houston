// Engine behaviour under rate limits, against a real Postgres (fake connector, no provider).
//   MAIL_SYNC_IT=1 pnpm vitest run src/server/mail/sync.integration.test.ts
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { db } from "@/db";
import { mailAccounts, mailMessages } from "@/db/schema/mail";
import { createAccount, removeAccount } from "./accounts";
import { MailConnectError, type MailConnector, type PullResult, type RemoteMessage } from "./connectors/types";
import { releaseQuotaParkedAccounts, syncAccount } from "./sync";
import { splitSyncState } from "./sync-progress";

const tag = Date.now().toString(36);
const ids: number[] = [];

function msg(id: string): RemoteMessage {
  const raw = `Message-ID: <${id}-${tag}@it.test>\r\nFrom: a@it.test\r\nTo: me-${tag}@it.test\r\nSubject: ${id}\r\nDate: ${new Date().toUTCString()}\r\n\r\nbody ${id}`;
  return { remoteId: `${id}-${tag}`, folder: "inbox", labels: ["INBOX"], flags: { seen: false, flagged: false, answered: false }, raw: Buffer.from(raw) };
}

function fake(steps: ((state: Record<string, unknown>) => PullResult | Promise<PullResult>)[]) {
  let i = 0;
  const seen: Record<string, unknown>[] = [];
  const c = {
    provider: "gmail",
    method: "gmail_api",
    capabilities: () => ({ idle: false, savesSentCopy: true, threadIds: true, incremental: true }),
    pullChanges: async (state: Record<string, unknown>) => {
      seen.push(state);
      const step = steps[Math.min(i++, steps.length - 1)];
      return step(state);
    },
  } as unknown as MailConnector;
  return { c, seen, calls: () => i };
}

async function account(suffix: string) {
  const id = await createAccount({
    provider: "gmail",
    method: "gmail_api",
    address: `me-${suffix}-${tag}@it.test`,
    credentials: { kind: "oauth", accessToken: "x", refreshToken: "y", expiresAt: Date.now() + 3600_000 },
  });
  ids.push(id);
  return id;
}

const row = async (id: number) => (await db.select().from(mailAccounts).where(eq(mailAccounts.id, id)))[0];
const count = async (id: number) => (await db.select({ id: mailMessages.id }).from(mailMessages).where(eq(mailMessages.accountId, id))).length;

describe.skipIf(!process.env.MAIL_SYNC_IT)("sync engine and rate limits", () => {
  afterAll(async () => {
    for (const id of ids) await removeAccount(id);
  });

  it("a rate limit mid-import keeps the mail, pauses, keeps 'syncing', then resumes from the cursor", async () => {
    const id = await account("a");
    const f = fake([
      () => ({ added: [msg("m1"), msg("m2")], changed: [], removed: [], state: { backfill: { after: 1, next: "p2", ids: ["m3"] } }, more: true, throttled: { retryAfterMs: 90_000, message: "Gmail API 403: Quota exceeded" } }),
      (s) => {
        expect(s).toEqual({ backfill: { after: 1, next: "p2", ids: ["m3"] } }); // engine keys stripped
        return { added: [msg("m3")], changed: [], removed: [], state: { historyId: "77", coveredAfter: 1 }, more: false };
      },
    ]);

    const r1 = await syncAccount(id, { connector: f.c });
    expect(r1).toMatchObject({ added: 2, more: true });
    expect("pausedUntil" in r1 && r1.pausedUntil! - Date.now()).toBeGreaterThan(85_000);
    let a = await row(id);
    expect(a.status).toBe("syncing");
    expect(a.lastError).toBeNull();
    expect(splitSyncState(a.syncState).engine).toMatchObject({ importing: true, imported: 2, pauses: 1 });
    expect(await count(id)).toBe(2);

    // Worker tick during the pause: nothing is called.
    const r2 = await syncAccount(id, { connector: f.c });
    expect(r2).toMatchObject({ skipped: true });
    expect(f.calls()).toBe(1);

    // "Sync now" goes ahead and finishes the import.
    const r3 = await syncAccount(id, { connector: f.c, force: true });
    expect(r3).toMatchObject({ added: 1, more: false });
    a = await row(id);
    expect(a.status).toBe("ok");
    expect(a.lastSyncAt).not.toBeNull();
    expect(a.syncState).toEqual({ historyId: "77", coveredAfter: 1, engine: { imported: 3 } });
    expect(await count(id)).toBe(3);
  });

  it("a thrown quota error is a pause, not needs_auth; auth and setup errors are told apart", async () => {
    const id = await account("b");
    const quota = new MailConnectError("Gmail API 429: Too many", "Paused by Gmail", "quota");
    quota.retryAfterMs = null;
    await syncAccount(id, { connector: fake([() => Promise.reject(quota)]).c });
    let a = await row(id);
    expect([a.status, a.lastError]).toEqual(["syncing", null]); // first import never got going
    expect(splitSyncState(a.syncState).engine.pausedUntil).toBeGreaterThan(Date.now());

    await syncAccount(id, { connector: fake([() => Promise.reject(new MailConnectError("Gmail API 403: API disabled", "Enable the Gmail API", "setup"))]).c, force: true });
    a = await row(id);
    expect(a.status).toBe("error");

    await syncAccount(id, { connector: fake([() => Promise.reject(new MailConnectError("Gmail API 401", "Reconnect Google", "auth"))]).c, force: true });
    a = await row(id);
    expect(a.status).toBe("needs_auth");
  });

  it("Sync now takes an account out of needs_auth when the pull works", async () => {
    const id = await account("c");
    await db.update(mailAccounts).set({ status: "needs_auth", lastError: "old" }).where(eq(mailAccounts.id, id));
    await syncAccount(id, { connector: fake([() => ({ added: [], changed: [], removed: [], state: { historyId: "1" }, more: false })]).c, force: true });
    const a = await row(id);
    expect([a.status, a.lastError]).toEqual(["ok", null]);
  });

  it("releases accounts parked as needs_auth by a quota error, leaves real auth failures alone", async () => {
    const parked = await account("d");
    const revoked = await account("e");
    await db
      .update(mailAccounts)
      .set({
        status: "needs_auth",
        lastError:
          "Gmail API 403: Quota exceeded for quota metric 'Total Query Cost' and limit 'Units per minute per user' of service 'gmail.googleapis.com' — Reconnect Gmail: the token was revoked or the Gmail API is not enabled in your Google Cloud project",
      })
      .where(eq(mailAccounts.id, parked));
    await db.update(mailAccounts).set({ status: "needs_auth", lastError: "Google token request failed: invalid_grant — Reconnect Google" }).where(eq(mailAccounts.id, revoked));

    const released = await releaseQuotaParkedAccounts();
    expect(released).toContain(parked);
    expect(released).not.toContain(revoked);
    expect((await row(parked)).status).toBe("ok");
    expect((await row(revoked)).status).toBe("needs_auth");
  });
});
