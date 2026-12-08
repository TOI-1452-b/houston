// Mail seed (VITA-126..131). Default boxes always; sample mailboxes + mail only with --sample.
// Sample accounts are marked isSample: they never contact a provider and sends complete locally.
// `MAIL_SEED_BULK=20000 pnpm db:seed --sample` adds bulk mail for the performance check.
import { count, eq, sql } from "drizzle-orm";
import { db } from "../index";
import { mailAccounts, mailBoxes, mailBoxMemberships, mailContactAddresses, mailMessages } from "../schema/mail";
import { ensureDefaultBoxes, loadContext } from "../../server/mail/context";
import { buildMime, newMessageId } from "../../server/mail/mime";
import { applyPull } from "../../server/mail/sync";
import { mergeContacts } from "../../server/mail/conversations";
import { updateMailSettings } from "../../server/mail/settings";
import { setVip } from "../../server/mail/conversations";
import type { RemoteMessage } from "../../server/mail/connectors/types";
import type { MailFolder } from "../schema/mail";
import type { SeedFn } from "./index";

type Who = { address: string; name?: string };

const ME = {
  work: { address: "work@company.com", name: "Lenny" },
  gmail: { address: "personal@gmail.com", name: "Lenny" },
  icloud: { address: "me@icloud.com", name: "Lenny" },
  proton: { address: "you@proton.me", name: "Lenny" },
};

const P = {
  lena: { address: "lena.weber@atlas-advisory.com", name: "Lena Weber" },
  notary: { address: "termine@notariat-hamburg.de", name: "Notary office" },
  jonasP: { address: "jonas@ttcombinator.com", name: "Jonas Keller" },
  jonasG: { address: "jonas.keller@gmail.com", name: "Jonas Keller" },
  hetzner: { address: "billing@hetzner.com", name: "Hetzner" },
  mama: { address: "mama.t@icloud.com", name: "Family" },
  papa: { address: "papa.t@icloud.com", name: "Papa" },
  sis: { address: "jule.t@icloud.com", name: "Jule" },
  coolify: { address: "no-reply@coolify.io", name: "Coolify" },
  office: { address: "office@company.com", name: "Steering committee" },
  steering: { address: "steering@company.com", name: "Steering committee" },
  max: { address: "max.becker@gmail.com", name: "Max Becker" },
  anna: { address: "anna.roth@gmail.com", name: "Anna Roth" },
  investor: { address: "c.meyer@northstar.vc", name: "Clara Meyer" },
  amazon: { address: "bestellbestaetigung@amazon.de", name: "Amazon.de" },
  paypal: { address: "service@paypal.de", name: "PayPal" },
  apple: { address: "no_reply@email.apple.com", name: "Apple" },
  dealteam: { address: "deal-team@company.com", name: "Deal team" },
};

type Spec = {
  key: string;
  acc: keyof typeof ME;
  folder?: MailFolder;
  from: Who;
  to: Who[];
  cc?: Who[];
  subject: string;
  text: string;
  /** minutes ago */
  ago: number;
  seen?: boolean;
  flagged?: boolean;
  replyTo?: string; // key of the parent
  list?: { id: string; unsubscribe: string };
  attachments?: { filename: string; contentType: string; size: number }[];
};

const H = 60;
const D = 24 * 60;
const daysAgoAt = (d: number, h: number, m = 0) => {
  const now = new Date();
  const t = new Date(now);
  t.setDate(now.getDate() - d);
  t.setHours(h, m, 0, 0);
  return Math.max(1, Math.round((now.getTime() - t.getTime()) / 60000));
};

function specs(): Spec[] {
  const mon = new Date().getDay() === 1 ? 7 : (new Date().getDay() + 6) % 7; // days since last Monday
  return [
    // Lena · Project Atlas (work, 3 messages + earlier NDA thread)
    { key: "nda1", acc: "work", from: P.lena, to: [ME.work], subject: "NDA addendum for Atlas", text: "Hi Lenny,\n\nattached is the NDA addendum the buyer asked for. Could you sign it by Wednesday?\n\nBest,\nLena", ago: 9 * D, seen: true, attachments: [{ filename: "NDA_Addendum.pdf", contentType: "application/pdf", size: 182_000 }] },
    { key: "nda2", acc: "work", folder: "sent", from: ME.work, to: [P.lena], subject: "Re: NDA addendum for Atlas", text: "Signed and attached. Let me know if you need anything else.\n\nOn Tue, Lena Weber wrote:\n> attached is the NDA addendum", ago: 8 * D, replyTo: "nda1" },
    { key: "atlas1", acc: "work", folder: "archive", from: P.lena, to: [ME.work], subject: "Data room access for Project Atlas", text: "Hi Lenny,\n\nthe two advisors from the buyer side need access to the data room. Can you set that up?\n\nThanks,\nLena", ago: daysAgoAt(mon, 9, 12), seen: true },
    { key: "atlas2", acc: "work", folder: "sent", from: ME.work, to: [P.lena], subject: "Re: Data room access for Project Atlas", text: "Sure, which folders?\n\nAm Montag schrieb Lena Weber:\n> the two advisors from the buyer side need access", ago: daysAgoAt(mon, 10, 40), replyTo: "atlas1" },
    {
      key: "atlas3",
      acc: "work",
      from: P.lena,
      to: [ME.work],
      cc: [P.dealteam],
      subject: "Re: Data room access for Project Atlas",
      text: "Hi Lenny, both advisors need read access to folders 1–4 by Friday. I've attached the updated index. Could you also tell me whether the tax folder should be visible to them? Thanks, Lena\n\nOn Mon, Lenny wrote:\n> Sure, which folders?",
      ago: daysAgoAt(0, 8, 51),
      replyTo: "atlas2",
      attachments: [{ filename: "Index_v2.xlsx", contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", size: 48_000 }],
    },
    // Notary
    { key: "notary", acc: "gmail", from: P.notary, to: [ME.gmail], subject: "Appointment confirmed: Thu 15:00", text: "Dear Mr. Tappe,\n\nyour appointment on Thursday at 15:00 is confirmed. Please bring your ID and the signed draft.\n\nKind regards\nNotariat", ago: daysAgoAt(0, 8, 12) },
    // Jonas · Proton + Gmail
    { key: "thesis1", acc: "proton", from: P.jonasP, to: [ME.proton], subject: "Thesis one-pager", text: "Here is the first draft of the thesis one-pager. Thoughts?\n\nJonas", ago: daysAgoAt(mon, 10, 2), seen: true, attachments: [{ filename: "Thesis_v1.pdf", contentType: "application/pdf", size: 1_200_000 }] },
    { key: "thesis2", acc: "proton", folder: "sent", from: ME.proton, to: [P.jonasP], subject: "Re: Thesis one-pager", text: "Thanks! I'll read it tonight.", ago: daysAgoAt(mon, 11, 30), replyTo: "thesis1" },
    { key: "thesis3", acc: "proton", from: P.jonasP, to: [ME.proton], subject: "Re: Thesis one-pager", text: "Looks good. Two comments on the market size: we should split DACH and EU, and add the source for the 2025 numbers.\n\nOn Mon, Lenny wrote:\n> Thanks! I'll read it tonight.\n>\n> > Here is the first draft of the thesis one-pager.", ago: daysAgoAt(1, 18, 40), seen: true, replyTo: "thesis2" },
    { key: "thesis4", acc: "proton", from: P.jonasP, to: [ME.proton], subject: "Re: Thesis one-pager", text: "Also: can we meet on Thursday?", ago: daysAgoAt(1, 18, 41), seen: true, replyTo: "thesis3" },
    { key: "meet1", acc: "gmail", folder: "sent", from: ME.gmail, to: [P.jonasG], subject: "Meeting Thursday", text: "Thursday 16:00 works. I'll send an invite.", ago: daysAgoAt(0, 8, 5) },
    { key: "meet2", acc: "gmail", from: P.jonasG, to: [ME.gmail], subject: "Re: Meeting Thursday", text: "Perfect, see you then.\n\n-- \nJonas Keller\nTT Combinator · Partner", ago: daysAgoAt(0, 9, 12), replyTo: "meet1" },
    // Receipts
    { key: "hetzner", acc: "proton", from: P.hetzner, to: [ME.proton], subject: "Invoice 2026-12", text: "Dear customer,\n\nyour invoice for December is available in the Hetzner console. Amount: 23.80 EUR.\n\nYour Hetzner team", ago: daysAgoAt(1, 7, 0), seen: true, attachments: [{ filename: "Hetzner_2026-12.pdf", contentType: "application/pdf", size: 64_000 }] },
    { key: "amazon", acc: "gmail", from: P.amazon, to: [ME.gmail], subject: "Ihre Bestellung bei Amazon.de", text: "Vielen Dank für Ihre Bestellung. Lieferung voraussichtlich Donnerstag.", ago: 2 * D + 3 * H, list: { id: "<orders.amazon.de>", unsubscribe: "<https://amazon.de/unsub>" } },
    { key: "paypal", acc: "gmail", from: P.paypal, to: [ME.gmail], subject: "Receipt for your payment to Notion Labs", text: "You sent a payment of 10.00 USD to Notion Labs.", ago: 3 * D, seen: true },
    { key: "apple", acc: "icloud", from: P.apple, to: [ME.icloud], subject: "Your receipt from Apple", text: "iCloud+ 200 GB · 2.99 EUR", ago: 5 * D, seen: true },
    // Family group (iCloud)
    { key: "brunch", acc: "icloud", from: P.mama, to: [ME.icloud, P.papa, P.sis], subject: "Brunch on Saturday?", text: "Who brings what? I can do the bread and the eggs.\n\nVon meinem iPhone gesendet", ago: daysAgoAt(mon, 19, 0), seen: true },
    { key: "brunch2", acc: "icloud", from: P.sis, to: [P.mama, ME.icloud, P.papa], subject: "Re: Brunch on Saturday?", text: "I'll bring a cake!", ago: daysAgoAt(mon, 20, 15), seen: true, replyTo: "brunch" },
    // Notifications
    { key: "coolify", acc: "gmail", from: P.coolify, to: [ME.gmail], subject: "Deployment finished", text: "command-center deployed successfully on production.", ago: daysAgoAt(mon, 7, 30), seen: true },
    { key: "coolify2", acc: "gmail", from: P.coolify, to: [ME.gmail], subject: "Backup succeeded", text: "Daily database backup completed (houston, 42 MB).", ago: 6 * H },
    // CC only
    { key: "steering", acc: "work", from: P.office, to: [P.steering], cc: [ME.work], subject: "Agenda for Thursday", text: "Attached is the agenda, please add your points by Wednesday noon.", ago: daysAgoAt(mon, 13, 0), seen: true, attachments: [{ filename: "Agenda.pdf", contentType: "application/pdf", size: 92_000 }] },
    { key: "steering2", acc: "work", from: P.office, to: [P.steering], cc: [ME.work], subject: "Room change for the steering meeting", text: "We moved to room 4.12.", ago: 5 * H },
    // People
    { key: "max1", acc: "gmail", from: P.max, to: [ME.gmail], subject: "Climbing gym membership", text: "Shall we get the 10-visit card together? It's cheaper.", ago: 4 * D + 2 * H, seen: true },
    { key: "max2", acc: "gmail", folder: "sent", from: ME.gmail, to: [P.max], subject: "Re: Climbing gym membership", text: "Sounds good, let's do it", ago: 4 * D, replyTo: "max1" },
    { key: "anna", acc: "gmail", from: P.anna, to: [ME.gmail], subject: "Thanks for the intro!", text: "Thanks for the intro to Jonas! We're meeting next week.\n\nCheers,\nAnna", ago: 5 * D + 4 * H, seen: true },
    // Waiting for reply (I wrote last, 3 days ago)
    { key: "inv1", acc: "work", folder: "sent", from: ME.work, to: [P.investor], subject: "Fund thesis – first draft", text: "Hi Clara,\n\nas promised, here is the first draft of the fund thesis. Would love your feedback before Friday.\n\nBest\nLenny", ago: 3 * D + 2 * H, attachments: [{ filename: "Fund_thesis_v1.pdf", contentType: "application/pdf", size: 640_000 }] },
    // Newsletters
    ...[
      ["The Batch", "thebatch@deeplearning.ai", "This week: small models, big context windows"],
      ["Stratechery", "email@stratechery.com", "The AI Platform Shift, Part 3"],
      ["TLDR", "dan@tldrnewsletter.com", "TLDR 2026-12-08: Postgres 19 beta, chip export rules"],
      ["Product Hunt Daily", "hello@digest.producthunt.com", "Top products launching today"],
      ["Handelsblatt Morning Briefing", "morningbriefing@handelsblatt.com", "Was heute wichtig ist"],
      ["Y Combinator", "newsletter@ycombinator.com", "YC Startup Library: how to raise a seed round"],
    ].map(
      ([name, address, subject], i): Spec => ({
        key: `nl${i}`,
        acc: i % 2 ? "gmail" : "proton",
        from: { name, address },
        to: [i % 2 ? ME.gmail : ME.proton],
        subject,
        text: `${subject}.\n\nRead online · Unsubscribe`,
        ago: i * 7 * H + 2 * H,
        seen: i > 2,
        list: { id: `<${name.toLowerCase().replace(/\W+/g, "-")}.list>`, unsubscribe: `<https://example.com/unsubscribe/${i}>` },
      }),
    ),
    // Archive + spam
    { key: "old1", acc: "icloud", folder: "archive", from: P.sis, to: [ME.icloud], subject: "Photos from the summer", text: "Here are the photos from the lake!", ago: 40 * D, seen: true },
    { key: "spam1", acc: "gmail", folder: "spam", from: { address: "winner@lotto-gewinn.biz", name: "Lotto" }, to: [ME.gmail], subject: "You have won 1,000,000 EUR", text: "Click here to claim.", ago: 2 * D, seen: false },
  ];
}

async function sampleMail() {
  const accounts = await db
    .insert(mailAccounts)
    .values([
      { provider: "microsoft", method: "graph", label: "Outlook · work", address: ME.work.address, displayName: "Lenny", color: "#A89BE0", isWork: true, isSample: true, position: 0, signature: "Lenny\nCompany GmbH", lastSyncAt: new Date() },
      { provider: "gmail", method: "gmail_api", label: "Gmail · personal", address: ME.gmail.address, displayName: "Lenny", color: "#7FA6D9", isSample: true, position: 1, lastSyncAt: new Date() },
      { provider: "imap", method: "imap_password", label: "iCloud", address: ME.icloud.address, displayName: "Lenny", color: "#E0B567", isSample: true, position: 2, lastSyncAt: new Date() },
      { provider: "proton_bridge", method: "proton_bridge", label: "Proton", address: ME.proton.address, displayName: "Lenny", color: "#8DB8A9", isSample: true, position: 3, lastSyncAt: new Date() },
    ])
    .returning({ id: mailAccounts.id, address: mailAccounts.address });
  const accId = (k: keyof typeof ME) => accounts.find((a) => a.address === ME[k].address)!.id;

  const all = specs().sort((a, b) => b.ago - a.ago);
  const msgIds = new Map<string, string>();
  const refs = new Map<string, string[]>();
  const ctx = await loadContext();
  for (const s of all) {
    const messageId = newMessageId(s.from.address);
    msgIds.set(s.key, messageId);
    const parentRefs = s.replyTo ? [...(refs.get(s.replyTo) ?? []), msgIds.get(s.replyTo)!] : [];
    refs.set(s.key, parentRefs);
    const raw = await buildMime({
      from: s.from,
      to: s.to,
      cc: s.cc,
      subject: s.subject,
      text: s.text,
      messageId,
      inReplyTo: s.replyTo ? msgIds.get(s.replyTo) : null,
      references: parentRefs,
      date: new Date(Date.now() - s.ago * 60_000),
      headers: s.list ? { "List-Id": s.list.id, "List-Unsubscribe": s.list.unsubscribe } : undefined,
      attachments: s.attachments?.map((a) => ({ filename: a.filename, contentType: a.contentType, content: Buffer.alloc(Math.min(a.size, 4096), 32) })),
    });
    const folder = s.folder ?? "inbox";
    const add: RemoteMessage = {
      remoteId: `sample:${s.key}`,
      folder,
      labels: [folder.toUpperCase()],
      flags: { seen: s.seen ?? folder !== "inbox", flagged: !!s.flagged, answered: false },
      raw,
    };
    await applyPull(accId(s.acc), { added: [add], changed: [], removed: [], state: {} }, ctx);
  }
  // Replies I sent mark the parent answered.
  await db.execute(sql`update mail_messages p set answered = true where exists (select 1 from mail_messages r where r.in_reply_to = p.message_id_header and r.from_me)`);

  // Jonas wrote from two addresses: one chat after merging (VITA-129).
  const contactOf = async (a: string) => (await db.select().from(mailContactAddresses).where(eq(mailContactAddresses.address, a)))[0]?.contactId;
  const j1 = await contactOf(P.jonasP.address);
  const j2 = await contactOf(P.jonasG.address);
  if (j1 && j2) await mergeContacts(j1, j2);
  const lena = await contactOf(P.lena.address);
  if (lena) await setVip(lena, true);

  // Prompt boxes ✦ with sample classifications (normally done by Claude Haiku in the worker).
  const [deal] = await db
    .insert(mailBoxes)
    .values({ kind: "prompt", name: "Deal-related", prompt: "Anything about M&A deals, due diligence, data rooms, advisors or NDAs.", accountIds: [accId("work")], icon: "✦", position: 2 })
    .returning();
  const [venture] = await db
    .insert(mailBoxes)
    .values({ kind: "prompt", name: "Venture & funding", prompt: "Mails about my ventures, investors, accelerators like YC, grants and funding calls.", accountIds: [accId("gmail"), accId("proton")], icon: "✦", position: 3 })
    .returning();
  await db.execute(sql`update mail_boxes set position = position + 2 where kind = 'smart' and key in ('newsletters', 'receipts')`);
  const byRemote = async (k: string) => (await db.select({ id: mailMessages.id }).from(mailMessages).where(eq(mailMessages.remoteId, `sample:${k}`)))[0]?.id;
  const ai: { k: string; box: number; reason: string }[] = [
    { k: "atlas3", box: deal.id, reason: "Data room access for advisors on an M&A deal" },
    { k: "atlas1", box: deal.id, reason: "Data room set-up for Project Atlas" },
    { k: "nda1", box: deal.id, reason: "NDA addendum for a buyer" },
    { k: "thesis3", box: venture.id, reason: "Comments on the venture thesis" },
    { k: "thesis1", box: venture.id, reason: "Thesis one-pager draft" },
    { k: "nl5", box: venture.id, reason: "YC fundraising content" },
  ];
  for (const a of ai) {
    const id = await byRemote(a.k);
    if (id) await db.insert(mailBoxMemberships).values({ messageId: id, boxId: a.box, source: "ai", reason: a.reason }).onConflictDoNothing();
  }
  await db.execute(sql`insert into mail_classified (message_id) select id from mail_messages on conflict do nothing`);
  await updateMailSettings({ promptBoxesEnabled: true });
}

/** Bulk mail for the performance acceptance check (direct inserts, no MIME). */
async function bulkMail(n: number) {
  const accs = await db.select({ id: mailAccounts.id, address: mailAccounts.address }).from(mailAccounts).where(eq(mailAccounts.isSample, true));
  if (!accs.length) return;
  const senders = Array.from({ length: 400 }, (_, i) => ({ address: `person${i}@example${i % 37}.com`, name: `Person ${i}` }));
  const batch = 1000;
  for (let off = 0; off < n; off += batch) {
    const threads = await db.execute(sql`
      insert into mail_threads (account_id, subject, last_message_at, message_count)
      select (${`{${accs.map((a) => a.id).join(",")}}`}::int[])[1 + (g % ${accs.length}::int)], 'Bulk subject ' || g, now() - make_interval(mins => g), 1
      from generate_series(${off}::int, ${Math.min(n, off + batch) - 1}::int) g returning id, account_id, subject, last_message_at
    `);
    const rows = (threads as unknown as { id: number; account_id: number; subject: string; last_message_at: string }[]).map((t, i) => {
      const s = senders[(off + i) % senders.length];
      const acc = accs.find((a) => a.id === Number(t.account_id))!;
      const list = (off + i) % 5 === 0;
      return {
        accountId: Number(t.account_id),
        remoteId: `bulk:${off + i}`,
        folder: ((off + i) % 7 === 0 ? "archive" : "inbox") as MailFolder,
        threadId: Number(t.id),
        fromAddress: s.address,
        fromName: s.name,
        to: [{ address: acc.address }],
        date: new Date(t.last_message_at),
        subject: t.subject,
        text: `Bulk message ${off + i} about invoices, meetings, data rooms and newsletters. Lorem ipsum dolor sit amet.`,
        snippet: `Bulk message ${off + i} about invoices, meetings…`,
        seen: (off + i) % 3 !== 0,
        toMe: true,
        listId: list ? "<bulk.list>" : null,
        listUnsubscribe: list ? "<https://example.com/u>" : null,
      };
    });
    await db.insert(mailMessages).values(rows);
  }
  console.log(`mail: ${n} bulk messages inserted (boxes for bulk mail: run recompute via the worker)`);
}

export const seedMail: SeedFn = async ({ sample }) => {
  await ensureDefaultBoxes();
  if (!sample) return;
  const [{ n }] = await db.select({ n: count() }).from(mailAccounts);
  if (n === 0) {
    await sampleMail();
    console.log("mail: sample mailboxes and mail added");
  }
  const bulk = Number(process.env.MAIL_SEED_BULK ?? 0);
  if (bulk > 0) await bulkMail(bulk);
};
