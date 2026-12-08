import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PasswordCredentials } from "./types";
import { MailConnectError } from "./types";

// ---------------------------------------------------------------------------
// In-memory IMAP server behind a fake ImapFlow (no network).

const fake = vi.hoisted(() => {
  type Msg = { uid: number; flags: Set<string>; source: Buffer; modseq: number; date: Date; threadId?: string };
  type Box = {
    path: string;
    name: string;
    flags: Set<string>;
    specialUse?: string;
    uidValidity: number;
    uidNext: number;
    modseq: number;
    messages: Msg[];
    /** Gmail scope filter for "[Gmail]/All Mail" (gmraw searches). */
    archived?: Set<number>;
  };
  type Server = {
    boxes: Map<string, Box>;
    condstore: boolean;
    moveUidPlus: boolean;
    connectError: unknown;
    clients: FakeImapFlow[];
    calls: { method: string; args: unknown[] }[];
  };
  const server: Server = {
    boxes: new Map(),
    condstore: false,
    moveUidPlus: true,
    connectError: null,
    clients: [],
    calls: [],
  };

  function addBox(path: string, opts: { specialUse?: string; flags?: string[]; uidValidity?: number } = {}): Box {
    const box: Box = {
      path,
      name: path.split("/").pop() ?? path,
      flags: new Set(opts.flags ?? []),
      specialUse: opts.specialUse,
      uidValidity: opts.uidValidity ?? 1,
      uidNext: 1,
      modseq: 1,
      messages: [],
    };
    server.boxes.set(path, box);
    return box;
  }
  function addMsg(path: string, subject: string, opts: { daysAgo?: number; flags?: string[] } = {}): number {
    const box = server.boxes.get(path);
    if (!box) throw new Error(`no box ${path}`);
    const uid = box.uidNext++;
    box.modseq++;
    box.messages.push({
      uid,
      flags: new Set(opts.flags ?? []),
      source: Buffer.from(`Subject: ${subject}\r\nMessage-ID: <${subject}@x>\r\n\r\nbody`),
      modseq: box.modseq,
      date: new Date(Date.now() - (opts.daysAgo ?? 0) * 86400000),
      threadId: `t-${subject}`,
    });
    return uid;
  }
  function reset() {
    server.boxes.clear();
    server.condstore = false;
    server.moveUidPlus = true;
    server.connectError = null;
    server.clients = [];
    server.calls = [];
  }

  function parseRange(range: unknown, box: Box): number[] {
    const uids = box.messages.map((m) => m.uid);
    const max = uids.length ? Math.max(...uids) : 0;
    if (Array.isArray(range)) return range.map(Number);
    const out: number[] = [];
    for (const part of String(range).split(",")) {
      const [a, b] = part.split(":");
      const from = a === "*" ? max : Number(a);
      const to = b === undefined ? from : b === "*" ? max : Number(b);
      const lo = Math.min(from, to);
      const hi = Math.max(from, to);
      for (const u of uids) if (u >= lo && u <= hi) out.push(u);
    }
    return out;
  }

  class FakeImapFlow {
    options: Record<string, unknown>;
    usable = false;
    enabled = new Set<string>();
    selected: Box | null = null;
    listeners = new Map<string, ((...args: unknown[]) => void)[]>();
    constructor(options: Record<string, unknown>) {
      this.options = options;
      server.clients.push(this);
    }
    get mailbox() {
      const b = this.selected;
      if (!b) return false;
      return {
        path: b.path,
        uidValidity: BigInt(b.uidValidity),
        uidNext: b.uidNext,
        highestModseq: server.condstore ? BigInt(b.modseq) : undefined,
        exists: b.messages.length,
      };
    }
    on(event: string, fn: (...args: unknown[]) => void) {
      this.listeners.set(event, [...(this.listeners.get(event) ?? []), fn]);
      return this;
    }
    emit(event: string, ...args: unknown[]) {
      for (const fn of this.listeners.get(event) ?? []) fn(...args);
    }
    private box(path: string): Box {
      const b = server.boxes.get(path);
      if (!b) throw new Error(`Mailbox doesn't exist: ${path}`);
      return b;
    }
    async connect() {
      if (server.connectError) throw server.connectError;
      this.usable = true;
      if (server.condstore) this.enabled.add("CONDSTORE");
    }
    async logout() {
      this.usable = false;
    }
    close() {
      this.usable = false;
    }
    async list() {
      return [...server.boxes.values()].map((b) => ({
        path: b.path,
        name: b.name,
        flags: b.flags,
        specialUse: b.specialUse,
        specialUseSource: b.specialUse ? "extension" : undefined,
      }));
    }
    async getMailboxLock(path: string) {
      this.selected = this.box(path);
      return { path, release: () => undefined };
    }
    async mailboxOpen(path: string) {
      this.selected = this.box(path);
      return this.mailbox;
    }
    async search(q: Record<string, unknown>) {
      server.calls.push({ method: "search", args: [q] });
      const b = this.selected;
      if (!b) return false;
      let msgs = b.messages;
      if (q.uid !== undefined) {
        const set = new Set(parseRange(q.uid, b));
        msgs = msgs.filter((m) => set.has(m.uid));
      }
      if (q.since instanceof Date) {
        const since = q.since;
        msgs = msgs.filter((m) => m.date >= since);
      }
      if (q.gmraw && b.archived) {
        const archived = b.archived;
        msgs = msgs.filter((m) => archived.has(m.uid));
      }
      if (q.header && typeof q.header === "object") {
        const id = String((q.header as Record<string, unknown>)["message-id"]);
        msgs = msgs.filter((m) => m.source.toString().includes(id));
      }
      return msgs.map((m) => m.uid);
    }
    async fetchAll(range: unknown, query: Record<string, unknown>, opts: Record<string, unknown> = {}) {
      server.calls.push({ method: "fetchAll", args: [range, query, opts] });
      const b = this.selected;
      if (!b) return [];
      const set = new Set(parseRange(range, b));
      let msgs = b.messages.filter((m) => set.has(m.uid));
      if (opts.changedSince !== undefined) {
        const since = Number(opts.changedSince);
        msgs = msgs.filter((m) => m.modseq > since);
      }
      return msgs.map((m, i) => ({
        seq: i + 1,
        uid: m.uid,
        flags: new Set(m.flags),
        source: query.source ? m.source : undefined,
        threadId: query.threadId ? m.threadId : undefined,
        modseq: BigInt(m.modseq),
      }));
    }
    private store(uids: number[], flags: string[], add: boolean) {
      const b = this.selected;
      if (!b) return false;
      for (const m of b.messages) {
        if (!uids.includes(m.uid)) continue;
        for (const f of flags) {
          if (add) m.flags.add(f);
          else m.flags.delete(f);
        }
        b.modseq++;
        m.modseq = b.modseq;
      }
      return true;
    }
    async messageFlagsAdd(uids: number[], flags: string[], opts: unknown) {
      server.calls.push({ method: "messageFlagsAdd", args: [uids, flags, opts] });
      return this.store(uids, flags, true);
    }
    async messageFlagsRemove(uids: number[], flags: string[], opts: unknown) {
      server.calls.push({ method: "messageFlagsRemove", args: [uids, flags, opts] });
      return this.store(uids, flags, false);
    }
    private copyTo(uids: number[], dest: string, remove: boolean) {
      const src = this.selected;
      if (!src) return false;
      const target = this.box(dest);
      const uidMap = new Map<number, number>();
      for (const m of src.messages.filter((x) => uids.includes(x.uid))) {
        const uid = target.uidNext++;
        target.modseq++;
        target.messages.push({ ...m, uid, flags: new Set(m.flags), modseq: target.modseq });
        uidMap.set(m.uid, uid);
      }
      if (remove) src.messages = src.messages.filter((x) => !uids.includes(x.uid));
      return {
        path: src.path,
        destination: dest,
        uidValidity: server.moveUidPlus ? BigInt(target.uidValidity) : undefined,
        uidMap: server.moveUidPlus ? uidMap : undefined,
      };
    }
    async messageMove(uids: number[], dest: string, opts: unknown) {
      server.calls.push({ method: "messageMove", args: [uids, dest, opts] });
      return this.copyTo(uids, dest, true);
    }
    async messageCopy(uids: number[], dest: string, opts: unknown) {
      server.calls.push({ method: "messageCopy", args: [uids, dest, opts] });
      return this.copyTo(uids, dest, false);
    }
    async messageDelete(uids: number[], opts: unknown) {
      server.calls.push({ method: "messageDelete", args: [uids, opts] });
      const b = this.selected;
      if (b) b.messages = b.messages.filter((m) => !uids.includes(m.uid));
      return true;
    }
    async append(path: string, raw: Buffer, flags: string[]) {
      server.calls.push({ method: "append", args: [path, raw, flags] });
      const b = this.box(path);
      const uid = b.uidNext++;
      b.modseq++;
      b.messages.push({ uid, flags: new Set(flags), source: raw, modseq: b.modseq, date: new Date() });
      return { destination: path, uid, uidValidity: BigInt(b.uidValidity) };
    }
    async status(path: string) {
      return { path, uidValidity: BigInt(this.box(path).uidValidity) };
    }
    async mailboxCreate(path: string) {
      server.calls.push({ method: "mailboxCreate", args: [path] });
      addBox(path);
      return { path, created: true };
    }
    async download(uid: string) {
      const m = this.selected?.messages.find((x) => x.uid === Number(uid));
      if (!m) return {};
      const source = m.source;
      return {
        meta: {},
        content: (async function* () {
          yield source.subarray(0, 5);
          yield source.subarray(5);
        })(),
      };
    }
  }

  const smtp = {
    sendMail: vi.fn(async (opts: unknown) => ({ messageId: "x", opts })),
    verify: vi.fn(async () => true),
    close: vi.fn(),
    createTransport: vi.fn((opts: unknown) => ({ opts, sendMail: smtp.sendMail, verify: smtp.verify, close: smtp.close })),
  };

  return { server, addBox, addMsg, reset, FakeImapFlow, smtp };
});

vi.mock("imapflow", () => ({ ImapFlow: fake.FakeImapFlow }));
vi.mock("nodemailer", () => ({ default: { createTransport: fake.smtp.createTransport } }));

import {
  ImapConnector,
  compactUids,
  expandUids,
  imapErrorHint,
  mapFolders,
  parseRemoteId,
  remoteIdOf,
} from "./imap";
import type { MailMethod, MailProvider } from "@/db/schema/mail";

const { server, addBox, addMsg } = fake;

const creds: PasswordCredentials = {
  kind: "password",
  user: "me@example.com",
  pass: "pw",
  imapHost: "imap.example.com",
  imapPort: 993,
  imapSecure: true,
  smtpHost: "smtp.example.com",
  smtpPort: 587,
  smtpSecure: false,
};

function connector(provider: MailProvider = "imap", method: MailMethod = "imap_password", c = creds) {
  return new ImapConnector(c, { accountId: 1, address: c.user, onCredentials: async () => undefined, provider, method });
}

const since = new Date(Date.now() - 90 * 86400000);

function standardBoxes() {
  addBox("INBOX", { specialUse: "\\Inbox" });
  addBox("Sent Messages");
  addBox("Drafts");
  addBox("Deleted Messages");
  addBox("Junk");
  addBox("Archive");
}

beforeEach(() => {
  fake.reset();
  vi.clearAllMocks();
});

describe("helpers", () => {
  it("builds and parses remote ids (path may contain colons)", () => {
    expect(remoteIdOf("INBOX", BigInt(42), 7)).toBe("INBOX:42:7");
    expect(parseRemoteId("Work:Clients:42:7")).toEqual({ path: "Work:Clients", uidValidity: "42", uid: 7 });
    expect(() => parseRemoteId("gmail-abc")).toThrow();
  });

  it("compacts uid lists", () => {
    expect(compactUids([5, 1, 2, 3, 9, 10, 2])).toBe("1:3,5,9:10");
    expect(expandUids("1:3,5,9:10")).toEqual([1, 2, 3, 5, 9, 10]);
    expect(expandUids("")).toEqual([]);
  });
});

describe("folder mapping", () => {
  const flags = (...f: string[]) => new Set(f);

  it("maps iCloud-style names without SPECIAL-USE", () => {
    const map = mapFolders(
      [
        { path: "INBOX", name: "INBOX", flags: flags() },
        { path: "Sent Messages", name: "Sent Messages", flags: flags() },
        { path: "Deleted Messages", name: "Deleted Messages", flags: flags() },
        { path: "Junk", name: "Junk", flags: flags() },
        { path: "Archive", name: "Archive", flags: flags() },
        { path: "Drafts", name: "Drafts", flags: flags() },
        { path: "Projects", name: "Projects", flags: flags() },
      ],
      "imap",
    );
    expect(Object.fromEntries(map.map((f) => [f.path, f.folder]))).toEqual({
      INBOX: "inbox",
      "Sent Messages": "sent",
      "Deleted Messages": "trash",
      Junk: "spam",
      Archive: "archive",
      Drafts: "drafts",
      Projects: "other",
    });
  });

  it("uses special-use flags and maps Gmail All Mail to archive only for gmail", () => {
    const list = [
      { path: "INBOX", name: "INBOX", flags: flags(), specialUse: "\\Inbox" },
      { path: "[Gmail]", name: "[Gmail]", flags: flags("\\Noselect") },
      { path: "[Gmail]/All Mail", name: "All Mail", flags: flags("\\All"), specialUse: "\\All" },
      { path: "[Gmail]/Sent Mail", name: "Sent Mail", flags: flags("\\Sent"), specialUse: "\\Sent" },
      { path: "[Gmail]/Spam", name: "Spam", flags: flags("\\Junk"), specialUse: "\\Junk" },
      { path: "[Gmail]/Bin", name: "Bin", flags: flags("\\Trash"), specialUse: "\\Trash" },
      { path: "[Gmail]/Important", name: "Important", flags: flags("\\Important") },
      { path: "Sent", name: "Sent", flags: flags() },
    ];
    const gmail = Object.fromEntries(mapFolders(list, "gmail").map((f) => [f.path, f.folder]));
    expect(gmail).toEqual({
      INBOX: "inbox",
      "[Gmail]/All Mail": "archive",
      "[Gmail]/Sent Mail": "sent",
      "[Gmail]/Spam": "spam",
      "[Gmail]/Bin": "trash",
      "[Gmail]/Important": "other",
      Sent: "other", // special-use \Sent wins over the name guess
    });
    const generic = Object.fromEntries(mapFolders(list, "imap").map((f) => [f.path, f.folder]));
    expect(generic["[Gmail]/All Mail"]).toBe("other");
  });

  it("prefers a real \\Archive over All Mail", () => {
    const map = mapFolders(
      [
        { path: "INBOX", name: "INBOX", flags: flags() },
        { path: "All", name: "All", flags: flags("\\All"), specialUse: "\\All" },
        { path: "Arch", name: "Arch", flags: flags("\\Archive"), specialUse: "\\Archive" },
      ],
      "gmail",
    );
    expect(map.find((f) => f.folder === "archive")?.path).toBe("Arch");
  });
});

describe("connection options", () => {
  it("disables the logger and passes TLS settings", async () => {
    addBox("INBOX");
    await connector("proton_bridge", "proton_bridge", {
      ...creds,
      imapHost: "proton-bridge",
      imapPort: 143,
      imapSecure: false,
      allowSelfSigned: true,
    }).listFolders();
    const opts = server.clients[0].options;
    expect(opts.logger).toBe(false);
    expect(opts.secure).toBe(false);
    expect(opts.doSTARTTLS).toBe(true);
    expect(opts.tls).toEqual({ rejectUnauthorized: false });
  });
});

describe("pullChanges", () => {
  it("first sync: window via SEARCH SINCE, newest first, maxMessages + backfill cursor", async () => {
    standardBoxes();
    addMsg("INBOX", "old", { daysAgo: 200 });
    for (let i = 1; i <= 5; i++) addMsg("INBOX", `m${i}`, { daysAgo: 10 - i });
    addMsg("Sent Messages", "s1", { daysAgo: 1 });
    const c = connector();

    const r1 = await c.pullChanges({}, { since, maxMessages: 3 });
    expect(r1.added.map((m) => m.remoteId)).toEqual(["INBOX:1:6", "INBOX:1:5", "INBOX:1:4"]);
    expect(r1.added[0]).toMatchObject({ folder: "inbox", labels: ["INBOX"], providerThreadId: "t-m5" });
    expect(r1.more).toBe(true);
    expect(server.calls.find((x) => x.method === "search")?.args[0]).toEqual({ all: true, since });

    const r2 = await c.pullChanges(r1.state, { since, maxMessages: 3 });
    expect(r2.added.map((m) => m.remoteId)).toEqual(["INBOX:1:3", "INBOX:1:2", "Sent Messages:1:1"]);
    expect(r2.more).toBe(false);
    expect(r2.added[2].folder).toBe("sent");

    const r3 = await c.pullChanges(r2.state, { since, maxMessages: 3 });
    expect(r3.added).toEqual([]);
    expect(r3.removed).toEqual([]);
    expect(r3.more).toBe(false);
  });

  it("incremental: fetches only UIDs >= uidNext", async () => {
    standardBoxes();
    addMsg("INBOX", "a");
    const c = connector();
    const r1 = await c.pullChanges({}, { since, maxMessages: 50 });
    expect(r1.added).toHaveLength(1);

    const r2 = await c.pullChanges(r1.state, { since, maxMessages: 50 });
    expect(r2.added).toHaveLength(0); // "N:*" quirk must not re-add the last message

    addMsg("INBOX", "b");
    addMsg("INBOX", "c", { daysAgo: 400 }); // moved in from elsewhere: old date, new UID
    server.calls = [];
    const r3 = await c.pullChanges(r2.state, { since, maxMessages: 50 });
    expect(r3.added.map((m) => m.remoteId)).toEqual(["INBOX:1:3", "INBOX:1:2"]);
    expect(server.calls.some((x) => x.method === "search" && (x.args[0] as { uid?: string }).uid === "2:*")).toBe(true);
  });

  it("keeps not-yet-fetched new mail pending when maxMessages truncates", async () => {
    standardBoxes();
    const c = connector();
    const r1 = await c.pullChanges({}, { since, maxMessages: 50 });
    for (let i = 0; i < 4; i++) addMsg("INBOX", `n${i}`);
    const r2 = await c.pullChanges(r1.state, { since, maxMessages: 2 });
    expect(r2.added.map((m) => m.remoteId)).toEqual(["INBOX:1:4", "INBOX:1:3"]);
    expect(r2.more).toBe(true);
    const r3 = await c.pullChanges(r2.state, { since, maxMessages: 2 });
    expect(r3.added.map((m) => m.remoteId)).toEqual(["INBOX:1:2", "INBOX:1:1"]);
    expect(r3.more).toBe(false);
  });

  it("CONDSTORE: flag changes via CHANGEDSINCE", async () => {
    server.condstore = true;
    standardBoxes();
    addMsg("INBOX", "a");
    addMsg("INBOX", "b");
    const c = connector();
    const r1 = await c.pullChanges({}, { since, maxMessages: 50 });
    const folders = (r1.state as { folders: Record<string, { highestModseq?: string }> }).folders;
    expect(folders.INBOX.highestModseq).toBeDefined();

    const inbox = server.boxes.get("INBOX");
    if (!inbox) throw new Error("inbox");
    const msg = inbox.messages[1];
    msg.flags.add("\\Seen");
    msg.flags.add("\\Answered");
    inbox.modseq++;
    msg.modseq = inbox.modseq;

    server.calls = [];
    const r2 = await c.pullChanges(r1.state, { since, maxMessages: 50 });
    expect(r2.changed).toEqual([{ remoteId: "INBOX:1:2", seen: true, flagged: false, answered: true }]);
    const flagFetch = server.calls.find((x) => x.method === "fetchAll");
    expect(flagFetch?.args[0]).toBe("1:*");
    expect(flagFetch?.args[2]).toEqual({ uid: true, changedSince: BigInt(folders.INBOX.highestModseq ?? "0") });
  });

  it("without CONDSTORE: polls flags of the last 500 and reports only differences", async () => {
    standardBoxes();
    addMsg("INBOX", "a", { flags: ["\\Seen"] });
    addMsg("INBOX", "b");
    const c = connector();
    const r1 = await c.pullChanges({}, { since, maxMessages: 50 });
    expect(r1.added.find((m) => m.remoteId === "INBOX:1:1")?.flags).toEqual({ seen: true, flagged: false, answered: false });

    const r2 = await c.pullChanges(r1.state, { since, maxMessages: 50 });
    expect(r2.changed).toEqual([]);

    server.boxes.get("INBOX")?.messages[1].flags.add("\\Flagged");
    const r3 = await c.pullChanges(r2.state, { since, maxMessages: 50 });
    expect(r3.changed).toEqual([{ remoteId: "INBOX:1:2", seen: false, flagged: true, answered: false }]);
  });

  it("reports deletions via the UID diff", async () => {
    standardBoxes();
    addMsg("INBOX", "a");
    addMsg("INBOX", "b");
    addMsg("INBOX", "c");
    const c = connector();
    const r1 = await c.pullChanges({}, { since, maxMessages: 50 });
    const inbox = server.boxes.get("INBOX");
    if (!inbox) throw new Error("inbox");
    inbox.messages = inbox.messages.filter((m) => m.uid !== 2);
    const r2 = await c.pullChanges(r1.state, { since, maxMessages: 50 });
    expect(r2.removed).toEqual(["INBOX:1:2"]);
    expect((r2.state as { folders: Record<string, { uids: string }> }).folders.INBOX.uids).toBe("1,3");
  });

  it("UIDVALIDITY change: drops all known ids and re-syncs the folder", async () => {
    standardBoxes();
    addMsg("INBOX", "a");
    addMsg("INBOX", "b");
    const c = connector();
    const r1 = await c.pullChanges({}, { since, maxMessages: 50 });
    const inbox = server.boxes.get("INBOX");
    if (!inbox) throw new Error("inbox");
    inbox.uidValidity = 99;
    const r2 = await c.pullChanges(r1.state, { since, maxMessages: 50 });
    expect(r2.removed.sort()).toEqual(["INBOX:1:1", "INBOX:1:2"]);
    expect(r2.added.map((m) => m.remoteId)).toEqual(["INBOX:99:2", "INBOX:99:1"]);
  });

  it("ignores state of other connectors", async () => {
    standardBoxes();
    addMsg("INBOX", "a");
    const r = await connector().pullChanges({ historyId: "123" }, { since, maxMessages: 50 });
    expect(r.added).toHaveLength(1);
  });
});

describe("actions", () => {
  it("setFlags groups by folder and skips stale UIDVALIDITY", async () => {
    standardBoxes();
    addMsg("INBOX", "a");
    addMsg("Archive", "b");
    await connector().setFlags(["INBOX:1:1", "Archive:1:1", "INBOX:7:1"], { seen: true, flagged: false });
    const stores = server.calls.filter((x) => x.method.startsWith("messageFlags"));
    expect(stores.map((x) => [x.method, x.args[0], x.args[1]])).toEqual([
      ["messageFlagsAdd", [1], ["\\Seen"]],
      ["messageFlagsRemove", [1], ["\\Flagged"]],
      ["messageFlagsAdd", [1], ["\\Seen"]],
      ["messageFlagsRemove", [1], ["\\Flagged"]],
    ]);
    expect(stores.every((x) => (x.args[2] as { uid: boolean }).uid)).toBe(true);
  });

  it("move returns old → new remote ids from the COPYUID map", async () => {
    standardBoxes();
    addMsg("INBOX", "a");
    addMsg("INBOX", "b");
    addMsg("Archive", "x");
    const map = await connector().move(["INBOX:1:1", "INBOX:1:2"], "archive");
    expect(map).toEqual({ "INBOX:1:1": "Archive:1:2", "INBOX:1:2": "Archive:1:3" });
    expect(server.boxes.get("INBOX")?.messages).toHaveLength(0);
  });

  it("move without UIDPLUS returns an empty map", async () => {
    standardBoxes();
    server.moveUidPlus = false;
    addMsg("INBOX", "a");
    expect(await connector().move(["INBOX:1:1"], "trash")).toEqual({});
    expect(server.boxes.get("Deleted Messages")?.messages).toHaveLength(1);
  });

  it("creates an Archive folder when the server has none", async () => {
    addBox("INBOX");
    addMsg("INBOX", "a");
    const map = await connector().move(["INBOX:1:1"], "archive");
    expect(server.calls.find((x) => x.method === "mailboxCreate")?.args).toEqual(["Archive"]);
    expect(map["INBOX:1:1"]).toBe("Archive:1:1");
  });

  it("Gmail: archive moves INBOX → All Mail, unarchive copies back", async () => {
    addBox("INBOX", { specialUse: "\\Inbox" });
    addBox("[Gmail]/All Mail", { specialUse: "\\All", flags: ["\\All"] });
    addBox("[Gmail]/Trash", { specialUse: "\\Trash" });
    addMsg("INBOX", "a");
    const c = connector("gmail", "imap_password");
    await c.move(["INBOX:1:1"], "archive");
    expect(server.calls.find((x) => x.method === "messageMove")?.args.slice(0, 2)).toEqual([[1], "[Gmail]/All Mail"]);
    await c.move(["[Gmail]/All Mail:1:1"], "inbox");
    expect(server.calls.find((x) => x.method === "messageCopy")?.args.slice(0, 2)).toEqual([[1], "INBOX"]);
  });

  it("Gmail archive sync only covers mail outside Inbox/Sent/Drafts", async () => {
    addBox("INBOX", { specialUse: "\\Inbox" });
    const all = addBox("[Gmail]/All Mail", { specialUse: "\\All", flags: ["\\All"] });
    addMsg("[Gmail]/All Mail", "in-inbox");
    addMsg("[Gmail]/All Mail", "archived");
    all.archived = new Set([2]);
    const c = connector("gmail", "imap_password");
    const r1 = await c.pullChanges({}, { since, maxMessages: 50 });
    expect(r1.added.map((m) => [m.remoteId, m.folder])).toEqual([["[Gmail]/All Mail:1:2", "archive"]]);
    // Archived elsewhere: the old UID enters the scope and shows up as added.
    all.archived.add(1);
    const r2 = await c.pullChanges(r1.state, { since, maxMessages: 50 });
    expect(r2.added.map((m) => m.remoteId)).toEqual(["[Gmail]/All Mail:1:1"]);
    // Moved back to inbox: leaves the archive scope.
    all.archived.delete(2);
    const r3 = await c.pullChanges(r2.state, { since, maxMessages: 50 });
    expect(r3.removed).toEqual(["[Gmail]/All Mail:1:2"]);
  });

  it("send appends to Sent only when the provider keeps no copy", async () => {
    standardBoxes();
    const raw = Buffer.from("Subject: hi\r\nMessage-ID: <hi@x>\r\n\r\nyo");
    const res = await connector().send(raw, { from: "me@example.com", recipients: ["a@x.com", "b@x.com"] });
    expect(fake.smtp.createTransport).toHaveBeenCalledWith(
      expect.objectContaining({ host: "smtp.example.com", port: 587, secure: false, requireTLS: true }),
    );
    expect(fake.smtp.sendMail).toHaveBeenCalledWith({
      envelope: { from: "me@example.com", to: ["a@x.com", "b@x.com"] },
      raw,
    });
    expect(res.remoteId).toBe("Sent Messages:1:1");
    expect(server.calls.find((x) => x.method === "append")?.args[2]).toEqual(["\\Seen"]);

    server.calls = [];
    const gmail = await connector("gmail", "imap_password").send(raw, { from: "me@example.com", recipients: ["a@x.com"] });
    expect(gmail.remoteId).toBeNull();
    expect(server.calls.some((x) => x.method === "append")).toBe(false);
    expect(connector("proton_bridge", "proton_bridge").capabilities().savesSentCopy).toBe(true);
  });

  it("saveDraft appends with \\Draft and removes the previous draft", async () => {
    standardBoxes();
    const c = connector();
    const first = await c.saveDraft(Buffer.from("Subject: d1\r\n\r\n1"));
    expect(first.draftId).toBe("Drafts:1:1");
    expect(server.calls.find((x) => x.method === "append")?.args[2]).toEqual(["\\Draft", "\\Seen"]);
    const second = await c.saveDraft(Buffer.from("Subject: d2\r\n\r\n2"), first.draftId);
    expect(second.draftId).toBe("Drafts:1:2");
    expect(server.boxes.get("Drafts")?.messages.map((m) => m.uid)).toEqual([2]);
    await c.deleteDraft(second.draftId);
    expect(server.boxes.get("Drafts")?.messages).toHaveLength(0);
  });

  it("fetchRaw downloads by UID", async () => {
    standardBoxes();
    addMsg("INBOX", "raw");
    const raw = await connector().fetchRaw("INBOX:1:1");
    expect(raw.toString()).toContain("Subject: raw");
    await expect(connector().fetchRaw("INBOX:2:1")).rejects.toThrow(/UIDVALIDITY/);
  });

  it("watch idles on INBOX and debounces events", async () => {
    vi.useFakeTimers();
    try {
      addBox("INBOX");
      const onChange = vi.fn();
      const stop = await connector().watch(onChange);
      const client = server.clients[0];
      expect(client.selected?.path).toBe("INBOX");
      client.emit("exists", { path: "INBOX", count: 1, prevCount: 0 });
      client.emit("flags", { path: "INBOX", seq: 1, flags: new Set() });
      await vi.advanceTimersByTimeAsync(2100);
      expect(onChange).toHaveBeenCalledTimes(1);
      await stop();
      expect(client.usable).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("errors", () => {
  const authErr = Object.assign(new Error("Authentication failed"), { authenticationFailed: true });
  const refused = Object.assign(new Error("connect ECONNREFUSED 10.0.0.5:143"), { code: "ECONNREFUSED" });

  it("iCloud auth failure → app-specific password hint", () => {
    const e = imapErrorHint("imap", "imap_password", "imap.mail.me.com", authErr);
    expect(e).toBeInstanceOf(MailConnectError);
    expect(e.code).toBe("auth");
    expect(e.hint).toMatch(/app-specific password from appleid\.apple\.com/);
  });

  it("Gmail auth failure → app password hint", () => {
    const e = imapErrorHint("gmail", "imap_password", "imap.gmail.com", authErr);
    expect(e.hint).toMatch(/Google app password/);
    // nodemailer SMTP auth error
    const smtp = imapErrorHint("gmail", "imap_password", "smtp.gmail.com", Object.assign(new Error("Invalid login"), { code: "EAUTH", responseCode: 535 }));
    expect(smtp.code).toBe("auth");
    expect(smtp.hint).toMatch(/Google app password/);
  });

  it("Proton: bridge down vs wrong password", () => {
    const down = imapErrorHint("proton_bridge", "proton_bridge", "proton-bridge", refused);
    expect(down.code).toBe("bridge");
    expect(down.hint).toMatch(/proton-bridge/);
    const dns = imapErrorHint("proton_bridge", "proton_bridge", "proton-bridge", Object.assign(new Error("getaddrinfo ENOTFOUND proton-bridge"), { code: "ENOTFOUND" }));
    expect(dns.code).toBe("bridge");
    const timeout = imapErrorHint("proton_bridge", "proton_bridge", "proton-bridge", Object.assign(new Error("Connection timeout"), { code: "CONNECT_TIMEOUT" }));
    expect(timeout.code).toBe("bridge");
    const auth = imapErrorHint("proton_bridge", "proton_bridge", "proton-bridge", authErr);
    expect(auth.code).toBe("auth");
    expect(auth.hint).toMatch(/Bridge-generated password/);
  });

  it("generic network and auth", () => {
    const net = imapErrorHint("imap", "imap_password", "mail.example.org", refused);
    expect(net.code).toBe("network");
    expect(net.hint).toMatch(/host name and port/);
    const auth = imapErrorHint("imap", "imap_password", "mail.example.org", authErr);
    expect(auth.code).toBe("auth");
    expect(auth.hint).toMatch(/user name/);
  });

  it("verify maps IMAP and SMTP failures", async () => {
    addBox("INBOX");
    server.connectError = authErr;
    await expect(connector("imap", "imap_password", { ...creds, imapHost: "imap.mail.me.com" }).verify()).rejects.toMatchObject({
      code: "auth",
      hint: expect.stringMatching(/app-specific/),
    });
    server.connectError = null;
    fake.smtp.verify.mockRejectedValueOnce(refused);
    await expect(connector().verify()).rejects.toMatchObject({ code: "network" });
    await expect(connector().verify()).resolves.toEqual({ address: "me@example.com" });
  });
});
