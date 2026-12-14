// Contacts + project inbound channel against a real Postgres. Mail goes in through applyPull (no provider).
//   CONTACTS_DB_IT=1 pnpm vitest run src/server/contacts/contacts.integration.test.ts
import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { db } from "@/db";
import { contactProjects, contactSources } from "@/db/schema/contacts";
import { mailContactAddresses, mailMessages } from "@/db/schema/mail";
import { projectInboundItems } from "@/db/schema/projects";
import { setSetting } from "@/lib/settings";
import { createAccount, removeAccount } from "@/server/mail/accounts";
import type { RemoteMessage } from "@/server/mail/connectors/types";
import { loadContext } from "@/server/mail/context";
import { mergeContacts } from "@/server/mail/conversations";
import { ensureContact } from "@/server/mail/ingest";
import { applyPull } from "@/server/mail/sync";
import { createProject, deleteProject } from "@/server/projects/service";
import { markInboundRead } from "@/server/projects/inbound";
import { applyAddressBook } from "./addressbook-sync";
import { routeMail } from "./route";
import { assignContact, getContact, listContacts, resolveContactId, unassignContact } from "./service";
import { KEYS } from "./state";
import { syncMailContacts } from "./sync-mail";

const tag = Date.now().toString(36);
const me = `me-${tag}@it.test`;
const lena = `lena-${tag}@it.test`;
const lenaHome = `lena-home-${tag}@it.test`;
const tom = `tom-${tag}@it.test`;
const stranger = `stranger-${tag}@it.test`;
const spammer = `spam-${tag}@it.test`;
const max1 = `max-${tag}@it.test`;
const max2 = `max-private-${tag}@it.test`;
const HOUR = 3600_000;
const DAY = 24 * HOUR;
let accountId = 0;
const projectIds: number[] = [];

function raw(o: { id: string; from: string; to: string; cc?: string; subject: string; ago: number; folder?: RemoteMessage["folder"]; seen?: boolean }): RemoteMessage {
  const headers = [
    `Message-ID: <${o.id}-${tag}@it.test>`,
    `From: ${o.from}`,
    `To: ${o.to}`,
    ...(o.cc ? [`Cc: ${o.cc}`] : []),
    `Subject: ${o.subject}`,
    `Date: ${new Date(Date.now() - o.ago).toUTCString()}`,
  ];
  return {
    remoteId: `${o.id}-${tag}`,
    folder: o.folder ?? "inbox",
    labels: [],
    flags: { seen: o.seen ?? false, flagged: false, answered: false },
    raw: Buffer.from(`${headers.join("\r\n")}\r\n\r\nbody of ${o.id}`),
  };
}

async function pull(msgs: RemoteMessage[]) {
  await applyPull(accountId, { added: msgs, changed: [], removed: [], state: {}, more: false }, await loadContext());
}
const mailId = async (id: string) => (await db.select({ id: mailMessages.id }).from(mailMessages).where(eq(mailMessages.remoteId, `${id}-${tag}`)))[0].id;
const mailSources = (address: string) =>
  db.select().from(contactSources).where(and(eq(contactSources.accountId, accountId), eq(contactSources.kind, "mail"), eq(contactSources.remoteId, address)));
const items = (projectId: number) => db.select().from(projectInboundItems).where(eq(projectInboundItems.projectId, projectId));
/** Routing starts from "now" (the first run only remembers where mail ends). */
async function routeFromHere() {
  await db.execute(`delete from settings where key = '${KEYS.routeCursor}'`);
  expect((await routeMail()).first).toBe(true);
}

describe.skipIf(!process.env.CONTACTS_DB_IT)("contacts and project inbound (db)", () => {
  beforeAll(async () => {
    accountId = await createAccount({
      provider: "gmail",
      method: "gmail_api",
      address: me,
      credentials: { kind: "oauth", accessToken: "x", refreshToken: "y", expiresAt: Date.now() + HOUR },
    });
    // Count only this test's mail: start the contact cursor at the current end.
    const [{ max }] = (await db.execute(`select coalesce(max(id), 0)::int as max from mail_messages`)) as unknown as { max: number }[];
    await setSetting(KEYS.mailCursor, max);
    for (const name of ["Atlas", "Borealis", "Cygnus"]) projectIds.push((await createProject({ name: `${name} ${tag}` }, { actor: "user" })).id);
    await pull([
      raw({ id: "r1", from: `Lena Weber <${lena}>`, to: me, cc: stranger, subject: "Atlas kickoff", ago: 10 * DAY, seen: true }),
      raw({ id: "r2", from: `Lena Weber <${lena}>`, to: me, subject: "Atlas budget", ago: 5 * DAY }),
      raw({ id: "s1", from: me, to: `Lena <${lena}>`, cc: `Tom <${tom}>`, subject: "Re: Atlas budget", ago: 4 * DAY, folder: "sent", seen: true }),
      raw({ id: "x1", from: `Spam <${spammer}>`, to: me, subject: "Win", ago: DAY, folder: "spam" }),
      raw({ id: "h1", from: `Lena <${lenaHome}>`, to: me, subject: "From home", ago: 3 * DAY, seen: true }),
    ]);
  });

  afterAll(async () => {
    if (projectIds.length) for (const id of projectIds) await deleteProject(id).catch(() => {});
    if (accountId) await removeAccount(accountId);
    const addrs = [lena, lenaHome, tom, stranger, spammer, max1, max2];
    const contactIds = (await db.select({ id: mailContactAddresses.contactId }).from(mailContactAddresses).where(inArray(mailContactAddresses.address, addrs))).map((r) => r.id);
    if (contactIds.length) await db.execute(`delete from mail_contacts where id in (${contactIds.join(",")})`);
  });

  it("syncs senders of received mail and recipients of sent mail, with counters", async () => {
    await syncMailContacts();
    expect((await mailSources(lena))[0]).toMatchObject({ receivedCount: 2, sentCount: 1 });
    expect((await mailSources(tom))[0]).toMatchObject({ receivedCount: 0, sentCount: 1 });
    expect(await mailSources(stranger)).toHaveLength(0); // Cc'd on received mail
    expect(await mailSources(spammer)).toHaveLength(0); // spam
    expect(await mailSources(me)).toHaveLength(0);
  });

  it("is incremental: a second run does not count again, new mail is added", async () => {
    await syncMailContacts();
    expect((await mailSources(lena))[0].receivedCount).toBe(2);
    await pull([raw({ id: "r3", from: `Lena Weber <${lena}>`, to: me, subject: "Atlas again", ago: HOUR })]);
    await syncMailContacts();
    expect((await mailSources(lena))[0].receivedCount).toBe(3);
    const { contacts } = await listContacts({ filter: "correspondents", q: tag });
    expect(contacts.map((c) => c.primaryAddress).sort()).toEqual([lena, tom].sort());
  });

  it("address book: all addresses of one entry end up on one contact; the address-book name wins", async () => {
    const before = await resolveContactId(lenaHome);
    expect(before).not.toBe(await resolveContactId(lena));
    await applyAddressBook(accountId, [{ remoteId: "people/lena", name: "Lena M. Weber", company: "Acme", emails: [lena, lenaHome], phones: ["+49 30 1"] }]);
    const id = await resolveContactId(lena);
    expect(await resolveContactId(lenaHome)).toBe(id);
    const c = (await getContact(id))!;
    expect(c.name).toBe("Lena M. Weber");
    expect(c.addresses.sort()).toEqual([lena, lenaHome].sort());
    expect(c.company).toBe("Acme");
    expect(c.phones).toEqual(["+49 30 1"]);
    expect((await listContacts({ filter: "addressbook", q: tag })).contacts.map((x) => x.id)).toEqual([id]);
  });

  it("assign with backfill: mail stays in the inbox, read state unchanged, read mail arrives read", async () => {
    const [atlas] = projectIds;
    const seenBefore = await db.select({ id: mailMessages.id, seen: mailMessages.seen, folder: mailMessages.folder }).from(mailMessages).where(eq(mailMessages.accountId, accountId));
    const r = await assignContact(lena, atlas, { backfillDays: 30 });
    expect(r.assigned).toBe(true);
    const got = await items(atlas);
    // r1, r2, r3 from lena@ and h1 from lena-home@; not the sent mail.
    expect(got.map((i) => i.title).sort()).toEqual(["Atlas again", "Atlas budget", "Atlas kickoff", "From home"]);
    const byTitle = Object.fromEntries(got.map((i) => [i.title, i]));
    expect(byTitle["Atlas kickoff"].readAt).not.toBeNull(); // seen mail arrives read
    expect(byTitle["Atlas budget"].readAt).toBeNull();
    const seenAfter = await db.select({ id: mailMessages.id, seen: mailMessages.seen, folder: mailMessages.folder }).from(mailMessages).where(eq(mailMessages.accountId, accountId));
    expect(seenAfter).toEqual(seenBefore);
    // Assigning again is harmless.
    expect((await assignContact(lena, atlas)).alreadyAssigned).toBe(true);
    expect(await items(atlas)).toHaveLength(4);
  });

  it("routes new mail into every assigned project, idempotently", async () => {
    const [atlas, borealis] = projectIds;
    await assignContact(lena, borealis, { backfillDays: 0 });
    await routeFromHere();
    await pull([raw({ id: "r4", from: `Lena <${lenaHome}>`, to: me, subject: "New numbers", ago: 60_000 })]);
    await routeMail();
    await routeMail(); // second pass re-checks the look-back window
    const a = (await items(atlas)).filter((i) => i.title === "New numbers");
    const b = (await items(borealis)).filter((i) => i.title === "New numbers");
    expect(a).toHaveLength(1);
    expect(b).toHaveLength(1);
    expect(a[0].readAt).toBeNull(); // fresh mail arrives unread
    expect(a[0].sourceRef).toBe(String(await mailId("r4")));
    expect(a[0].link).toMatch(/^\/mail\?thread=\d+$/);
  });

  it("read / unread only changes the project badge", async () => {
    const [atlas] = projectIds;
    const target = (await items(atlas)).find((i) => i.title === "New numbers")!;
    expect(await markInboundRead({ ids: [target.id] })).toBe(1);
    expect(await markInboundRead({ ids: [target.id], read: false })).toBe(1);
    await markInboundRead({ projectId: atlas });
    expect((await items(atlas)).every((i) => i.readAt)).toBe(true);
    const [m] = await db.select({ seen: mailMessages.seen }).from(mailMessages).where(eq(mailMessages.id, Number(target.sourceRef)));
    expect(m.seen).toBe(false);
  });

  it("merge keeps project assignments", async () => {
    const [atlas, , cygnus] = projectIds;
    const a = await ensureContact(max1, "Max", "person");
    const b = await ensureContact(max2, "Max", "person");
    await assignContact(b, cygnus, { backfillDays: 0 });
    await mergeContacts(a, b);
    const rows = await db.select().from(contactProjects).where(eq(contactProjects.contactId, a));
    expect(rows.map((r) => r.projectId)).toEqual([cygnus]);
    expect(atlas).toBeTruthy();
  });

  it("unassign stops routing; existing items stay", async () => {
    const [atlas, borealis] = projectIds;
    const before = (await items(borealis)).length;
    await unassignContact(lena, borealis);
    await pull([raw({ id: "r5", from: `Lena <${lena}>`, to: me, subject: "After unassign", ago: 30_000 })]);
    await routeMail();
    expect((await items(borealis)).length).toBe(before);
    expect((await items(atlas)).some((i) => i.title === "After unassign")).toBe(true);
  });

  it("address-book entries deleted in the provider lose their source row", async () => {
    await applyAddressBook(accountId, []);
    const rows = await db.select().from(contactSources).where(and(eq(contactSources.accountId, accountId), eq(contactSources.kind, "addressbook")));
    expect(rows).toHaveLength(0);
  });
});
