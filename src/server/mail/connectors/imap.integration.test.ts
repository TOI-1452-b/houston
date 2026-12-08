// Runs against GreenMail (docker-compose.dev.yml, profile "mailtest"):
//   docker compose -f docker-compose.dev.yml --profile mailtest up -d greenmail
//   MAIL_IT=1 pnpm vitest run src/server/mail/connectors/imap.integration.test.ts
// GreenMail: auth disabled, users created on first login/delivery, no SPECIAL-USE,
// no CONDSTORE — so this also covers the name-based folder fallback and flag polling.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ImapConnector } from "./imap";
import type { PullResult } from "./types";

const host = process.env.MAIL_IT_HOST ?? "127.0.0.1";
const user = `it-${Date.now()}@example.test`;
const since = new Date(Date.now() - 24 * 3600 * 1000);

function rawMail(subject: string, from = "sender@example.test", to = user): Buffer {
  const id = `<${subject.replace(/\W/g, "")}.${Math.random().toString(36).slice(2)}@example.test>`;
  return Buffer.from(
    [
      `From: ${from}`,
      `To: ${to}`,
      `Subject: ${subject}`,
      `Message-ID: ${id}`,
      `Date: ${new Date().toUTCString()}`,
      "MIME-Version: 1.0",
      "Content-Type: text/plain; charset=utf-8",
      "",
      `Body of ${subject}`,
      "",
    ].join("\r\n"),
  );
}

describe.skipIf(!process.env.MAIL_IT)("ImapConnector against GreenMail", () => {
  const connector = new ImapConnector(
    {
      kind: "password",
      user,
      pass: "secret",
      imapHost: host,
      imapPort: 3143,
      imapSecure: false,
      smtpHost: host,
      smtpPort: 3025,
      smtpSecure: false,
      allowSelfSigned: true,
    },
    { accountId: 1, address: user, onCredentials: async () => undefined, provider: "imap", method: "imap_password" },
  );
  let state: Record<string, unknown> = {};

  async function pull(): Promise<PullResult> {
    const res = await connector.pullChanges(state, { since, maxMessages: 50 });
    state = res.state;
    return res;
  }

  async function pullUntil(check: (r: PullResult) => boolean, label: string): Promise<PullResult> {
    for (let i = 0; i < 20; i++) {
      const r = await pull();
      if (check(r)) return r;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    throw new Error(`timed out waiting for ${label}`);
  }

  beforeAll(async () => {
    await connector.verify();
  });
  afterAll(async () => {
    await connector.close();
  });

  let inboxId = "";

  it("sends via SMTP and keeps a Sent copy (savesSentCopy=false)", async () => {
    expect(connector.capabilities().savesSentCopy).toBe(false);
    const res = await connector.send(rawMail("Hello IT", user, user), { from: user, recipients: [user] });
    expect(res.remoteId).toMatch(/^Sent:\d+:\d+$/);
  });

  it("pulls the delivered message into the inbox", async () => {
    const r = await pullUntil((x) => x.added.some((m) => m.folder === "inbox"), "inbox delivery");
    const msg = r.added.find((m) => m.folder === "inbox");
    expect(msg?.raw.toString()).toContain("Subject: Hello IT");
    expect(msg?.flags.seen).toBe(false);
    expect(msg?.remoteId).toMatch(/^INBOX:\d+:\d+$/);
    inboxId = msg?.remoteId ?? "";
    // The Sent copy from the previous test comes in the same cycle (or did already).
    const folders = await connector.listFolders();
    expect(folders.find((f) => f.path === "Sent")?.folder).toBe("sent");
    expect((await pull()).added).toHaveLength(0);
  });

  it("fetchRaw returns the source", async () => {
    const raw = await connector.fetchRaw(inboxId);
    expect(raw.toString()).toContain("Body of Hello IT");
  });

  it("reports flag changes after setFlags", async () => {
    await connector.setFlags([inboxId], { seen: true, flagged: true });
    const r = await pull();
    expect(r.changed).toContainEqual(expect.objectContaining({ remoteId: inboxId, seen: true, flagged: true }));
    expect((await pull()).changed).toHaveLength(0);
  });

  it("moves to archive (folder created on demand) and returns the new remote id", async () => {
    const map = await connector.move([inboxId], "archive");
    const newId = map[inboxId];
    expect(newId).toMatch(/^Archive:\d+:\d+$/);
    const r = await pull();
    expect(r.removed).toContain(inboxId);
    expect(r.added.map((m) => m.remoteId)).toContain(newId);
    expect(r.added.find((m) => m.remoteId === newId)?.folder).toBe("archive");
    inboxId = newId;
  });

  it("moves to trash", async () => {
    await connector.trash([inboxId]);
    const r = await pull();
    expect(r.removed).toContain(inboxId);
    expect(r.added.some((m) => m.folder === "trash")).toBe(true);
  });

  it("saves and replaces drafts", async () => {
    const first = await connector.saveDraft(rawMail("Draft v1"));
    expect(first.draftId).toMatch(/^Drafts:\d+:\d+$/);
    let r = await pull();
    expect(r.added.find((m) => m.remoteId === first.draftId)?.folder).toBe("drafts");

    const second = await connector.saveDraft(rawMail("Draft v2"), first.draftId);
    expect(second.draftId).not.toBe(first.draftId);
    r = await pull();
    expect(r.removed).toContain(first.draftId);
    expect(r.added.map((m) => m.remoteId)).toContain(second.draftId);

    await connector.deleteDraft(second.draftId);
    r = await pull();
    expect(r.removed).toContain(second.draftId);
  });
});
