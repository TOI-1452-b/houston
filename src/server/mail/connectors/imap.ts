// IMAP/SMTP connector (VITA-127): iCloud, Gmail with an app password, Proton Mail
// Bridge and any generic IMAP server. Speaks imapflow for IMAP and nodemailer for
// SMTP. No `server-only` import: the worker and the unit tests load this file too.
//
// remoteId = `${path}:${uidValidity}:${uid}`. It changes when a message is moved
// (new folder, new UID) — move() returns the old → new mapping when the server
// reports it (UIDPLUS / COPYUID).
import { ImapFlow } from "imapflow";
import type { FetchMessageObject, ListResponse, SearchObject } from "imapflow";
import nodemailer from "nodemailer";
import type { MailFolder, MailMethod, MailProvider } from "@/db/schema/mail";
import {
  MailConnectError,
  type ConnectorCapabilities,
  type CredentialSaver,
  type MailConnector,
  type PasswordCredentials,
  type PullOptions,
  type PullResult,
  type RemoteChange,
  type RemoteFlags,
  type RemoteMessage,
  type SendMeta,
} from "./types";

export type ImapConnectorOptions = {
  accountId: number;
  address: string;
  onCredentials: CredentialSaver;
  provider: MailProvider;
  method: MailMethod;
};

/** Per-folder sync cursor, stored (JSON) in mail_accounts.sync_state. */
export type ImapFolderState = {
  uidValidity: string;
  uidNext: number;
  highestModseq?: string;
  /** Compact IMAP sequence set ("1:40,42") of the UIDs the engine knows. */
  uids: string;
  /** New UIDs (>= old uidNext) not fetched yet because of maxMessages. */
  pending?: string;
  /** First-sync backfill: mail inside the window with uid < backfillBefore is still to fetch. */
  backfillBefore?: number;
  /** Flag bits of the last 500 UIDs, only kept for servers without CONDSTORE. */
  flags?: Record<string, number>;
};

export type ImapSyncState = { kind: "imap"; folders: Record<string, ImapFolderState> };

type FolderInfo = { path: string; folder: MailFolder; name: string; allMail: boolean };

const SYNC_ORDER: MailFolder[] = ["inbox", "sent", "drafts", "archive", "spam", "trash"];
const FLAG_WINDOW = 500;
const WATCH_DEBOUNCE_MS = 2000;
const WATCH_RETRY_MS = 30_000;

const SPECIAL_USE: Record<string, MailFolder> = {
  "\\Inbox": "inbox",
  "\\Sent": "sent",
  "\\Drafts": "drafts",
  "\\Archive": "archive",
  "\\Junk": "spam",
  "\\Trash": "trash",
};

const NAME_FALLBACK: [MailFolder, RegExp][] = [
  ["sent", /^(sent|sent messages|sent items|sent mail|gesendet|gesendete objekte|gesendete elemente)$/i],
  ["drafts", /^(drafts?|entw(ü|ue)rfe)$/i],
  ["archive", /^(archive|archives|archiv)$/i],
  ["spam", /^(junk|junk e-?mail|junk mail|spam|bulk mail)$/i],
  ["trash", /^(trash|deleted messages|deleted items|bin|papierkorb|gel(ö|oe)schte (objekte|elemente))$/i],
];

/** Folder names used when a folder has to be created (no Archive on the server). */
const CREATE_NAMES: Partial<Record<MailFolder, string>> = {
  archive: "Archive",
  drafts: "Drafts",
  sent: "Sent",
  trash: "Trash",
};

/** Gmail: "All Mail" minus what other synced folders already show = archived mail. */
const GMAIL_ARCHIVE_QUERY = "-in:inbox -in:sent -in:drafts";

// ---------------------------------------------------------------------------
// Pure helpers (exported for tests)

export function remoteIdOf(path: string, uidValidity: bigint | string, uid: number): string {
  return `${path}:${uidValidity.toString()}:${uid}`;
}

/** Parses from the right, so folder paths containing ":" survive. */
export function parseRemoteId(remoteId: string): { path: string; uidValidity: string; uid: number } {
  const last = remoteId.lastIndexOf(":");
  const mid = last > 0 ? remoteId.lastIndexOf(":", last - 1) : -1;
  const uid = Number(remoteId.slice(last + 1));
  const uidValidity = remoteId.slice(mid + 1, last);
  const path = remoteId.slice(0, mid);
  if (mid <= 0 || !Number.isInteger(uid) || uid <= 0 || !/^\d+$/.test(uidValidity)) {
    throw new Error(`Not an IMAP remote id: ${remoteId}`);
  }
  return { path, uidValidity, uid };
}

/** Sorted, de-duplicated UIDs → "1:3,7,9:10". */
export function compactUids(uids: Iterable<number>): string {
  const sorted = [...new Set(uids)].filter((u) => u > 0).sort((a, b) => a - b);
  const parts: string[] = [];
  let start = -1;
  let prev = -1;
  for (const u of sorted) {
    if (u === prev + 1) {
      prev = u;
      continue;
    }
    if (start > 0) parts.push(start === prev ? `${start}` : `${start}:${prev}`);
    start = u;
    prev = u;
  }
  if (start > 0) parts.push(start === prev ? `${start}` : `${start}:${prev}`);
  return parts.join(",");
}

export function expandUids(set: string | undefined): number[] {
  if (!set) return [];
  const out: number[] = [];
  for (const part of set.split(",")) {
    const [a, b] = part.split(":").map(Number);
    if (!Number.isInteger(a)) continue;
    const end = Number.isInteger(b) ? b : a;
    for (let u = Math.min(a, end); u <= Math.max(a, end); u++) out.push(u);
  }
  return out;
}

export function flagsFromSet(flags: Set<string> | undefined): RemoteFlags {
  return {
    seen: flags?.has("\\Seen") ?? false,
    flagged: flags?.has("\\Flagged") ?? false,
    answered: flags?.has("\\Answered") ?? false,
  };
}

function flagBits(f: RemoteFlags): number {
  return (f.seen ? 1 : 0) | (f.flagged ? 2 : 0) | (f.answered ? 4 : 0);
}

type ListEntry = Pick<ListResponse, "path" | "name" | "flags" | "specialUse"> & {
  specialUseSource?: ListResponse["specialUseSource"];
};

/** Maps an IMAP LIST to our folders; one path per synced folder, everything else "other". */
export function mapFolders(list: ListEntry[], provider: MailProvider): FolderInfo[] {
  const selectable = list.filter((e) => !e.flags.has("\\Noselect") && !e.flags.has("\\NonExistent"));
  const chosen = new Map<MailFolder, string>();
  const take = (folder: MailFolder, path: string) => {
    if (!chosen.has(folder) && ![...chosen.values()].includes(path)) chosen.set(folder, path);
  };
  // 1. INBOX and server-declared special-use flags.
  for (const e of selectable) {
    if (e.path.toUpperCase() === "INBOX") take("inbox", e.path);
  }
  for (const e of selectable) {
    const folder = e.specialUse ? SPECIAL_USE[e.specialUse] : undefined;
    if (folder && e.specialUseSource !== "name") take(folder, e.path);
  }
  // 2. Name guesses (imapflow's own and ours) for servers without SPECIAL-USE.
  for (const e of selectable) {
    const folder = e.specialUse ? SPECIAL_USE[e.specialUse] : undefined;
    if (folder) take(folder, e.path);
  }
  for (const e of selectable) {
    for (const [folder, re] of NAME_FALLBACK) {
      if (re.test(e.name) || re.test(e.path)) take(folder, e.path);
    }
  }
  // 3. Gmail has no \Archive; archiving there means "remove from Inbox", i.e. All Mail.
  if (provider === "gmail" && !chosen.has("archive")) {
    const all = selectable.find((e) => e.specialUse === "\\All" || e.flags.has("\\All"));
    if (all) take("archive", all.path);
  }
  const byPath = new Map([...chosen.entries()].map(([folder, path]) => [path, folder]));
  return selectable.map((e) => ({
    path: e.path,
    name: e.name,
    folder: byPath.get(e.path) ?? "other",
    allMail: e.specialUse === "\\All" || e.flags.has("\\All"),
  }));
}

function isLoopback(host: string): boolean {
  return host === "localhost" || host === "127.0.0.1" || host === "::1" || host.endsWith(".localhost");
}

// ---------------------------------------------------------------------------
// Error → user-facing hint

const NETWORK_CODES = new Set([
  "ECONNREFUSED",
  "ENOTFOUND",
  "ETIMEDOUT",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "ECONNRESET",
  "EAI_AGAIN",
  "EPIPE",
  "ESOCKET",
  "ECONNECTION",
  "EDNS",
  "ETIMEOUT",
  "CONNECT_TIMEOUT",
  "GREETING_TIMEOUT",
  "UPGRADE_TIMEOUT",
  "NoConnection",
  "EConnectionClosed",
  "ClosedAfterConnectText",
  "ClosedAfterConnectTLS",
]);

function readProp(err: unknown, key: string): unknown {
  return typeof err === "object" && err !== null && key in err ? (err as Record<string, unknown>)[key] : undefined;
}

function classifyError(err: unknown): { code: string; text: string; auth: boolean; tls: boolean } {
  const code = String(readProp(err, "code") ?? "");
  const text = [
    err instanceof Error ? err.message : String(err),
    readProp(err, "responseText"),
    readProp(err, "response"),
    readProp(err, "serverResponseCode"),
  ]
    .filter((v) => typeof v === "string")
    .join(" ");
  const responseCode = readProp(err, "responseCode");
  const auth =
    readProp(err, "authenticationFailed") === true ||
    (err instanceof Error && err.name === "AuthenticationFailure") ||
    code === "EAUTH" ||
    responseCode === 535 ||
    /AUTHENTICATIONFAILED|authentication failed|invalid credentials|login failed|\b535\b/i.test(text);
  const tls =
    readProp(err, "tlsFailed") === true ||
    /CERT|SELF_SIGNED|UNABLE_TO_VERIFY|ERR_TLS|ERR_SSL/.test(code) ||
    /certificate/i.test(text);
  return { code, text, auth, tls };
}

/**
 * Maps a connect/login/send failure to a MailConnectError with a provider-specific hint.
 * Pure; `host` is the IMAP or SMTP host that failed (iCloud is detected by host).
 */
export function imapErrorHint(
  provider: MailProvider,
  method: MailMethod,
  host: string,
  err: unknown,
): MailConnectError {
  if (err instanceof MailConnectError) return err;
  const { code, text, auth, tls } = classifyError(err);
  const network =
    !auth &&
    (NETWORK_CODES.has(code) ||
      /ECONNREFUSED|ENOTFOUND|ETIMEDOUT|EHOSTUNREACH|ECONNRESET|EAI_AGAIN|timed? ?out|timeout/i.test(text));
  const proton = method === "proton_bridge" || provider === "proton_bridge";
  const icloud = /(^|\.)(mail\.me\.com|icloud\.com|me\.com)$/i.test(host);
  const gmail = provider === "gmail" || /(^|\.)(gmail|googlemail)\.com$/i.test(host);

  let result: MailConnectError;
  if (proton && (network || tls)) {
    result = new MailConnectError(
      `Can't reach Proton Mail Bridge at ${host}.`,
      "Proton Mail Bridge is not running or not logged in. Start the `proton-bridge` container (profile `proton`) and run `login` in its terminal.",
      "bridge",
    );
  } else if (proton && auth) {
    result = new MailConnectError(
      "Proton Mail Bridge rejected the login.",
      "Use the Bridge-generated password shown by `info` in the Bridge terminal, not your Proton password.",
      "auth",
    );
  } else if (auth && icloud) {
    result = new MailConnectError(
      "iCloud rejected the login.",
      "Use an app-specific password from appleid.apple.com (Sign-In and Security → App-Specific Passwords), not your Apple ID password.",
      "auth",
    );
  } else if (auth && gmail) {
    result = new MailConnectError(
      "Gmail rejected the login.",
      "Use a Google app password (needs 2-step verification), or connect with the Gmail API instead.",
      "auth",
    );
  } else if (auth) {
    result = new MailConnectError(
      `${host} rejected the login.`,
      "Check the user name (usually the full email address) and the password.",
      "auth",
    );
  } else if (tls) {
    result = new MailConnectError(
      `Secure connection to ${host} failed.`,
      "The server's TLS certificate could not be verified. Check the host name and port (993/465 = TLS, 143/587 = STARTTLS).",
      "network",
    );
  } else if (network) {
    result = new MailConnectError(
      `Can't connect to ${host}.`,
      "Check the host name and port (IMAP 993 or 143, SMTP 465 or 587) and that this server can reach it.",
      "network",
    );
  } else if (/OVERQUOTA|quota/i.test(text)) {
    result = new MailConnectError(`${host}: mailbox is over quota.`, "Free up space in the mailbox and try again.", "quota");
  } else {
    result = new MailConnectError(
      `Mail server error (${host}): ${text || code || "unknown error"}`,
      "Check the server settings and try again.",
      "unknown",
    );
  }
  result.cause = err;
  return result;
}

// ---------------------------------------------------------------------------

function readSyncState(state: Record<string, unknown>): Record<string, ImapFolderState> {
  const folders = state.folders;
  if (state.kind !== "imap" || typeof folders !== "object" || folders === null) return {};
  const out: Record<string, ImapFolderState> = {};
  for (const [path, raw] of Object.entries(folders as Record<string, unknown>)) {
    if (typeof raw !== "object" || raw === null) continue;
    const r = raw as Record<string, unknown>;
    if (typeof r.uidValidity !== "string" || typeof r.uidNext !== "number") continue;
    out[path] = {
      uidValidity: r.uidValidity,
      uidNext: r.uidNext,
      highestModseq: typeof r.highestModseq === "string" ? r.highestModseq : undefined,
      uids: typeof r.uids === "string" ? r.uids : "",
      pending: typeof r.pending === "string" ? r.pending : undefined,
      backfillBefore: typeof r.backfillBefore === "number" ? r.backfillBefore : undefined,
      flags:
        typeof r.flags === "object" && r.flags !== null ? (r.flags as Record<string, number>) : undefined,
    };
  }
  return out;
}

function headerMessageId(raw: Buffer): string | null {
  const end = raw.indexOf("\r\n\r\n");
  const head = raw.subarray(0, end > 0 ? end : Math.min(raw.length, 64 * 1024)).toString("utf8");
  const m = /^message-id:\s*(<[^>\r\n]+>)/im.exec(head);
  return m ? m[1] : null;
}

type FolderWork = {
  info: FolderInfo;
  state: ImapFolderState;
  known: Set<number>;
  pending: number[];
  backfill: number[];
  takePending: number[];
  takeBackfill: number[];
};

export class ImapConnector implements MailConnector {
  readonly provider: MailProvider;
  readonly method: MailMethod;
  private client: ImapFlow | null = null;
  private connecting: Promise<ImapFlow> | null = null;
  private folderCache: FolderInfo[] | null = null;

  constructor(
    private creds: PasswordCredentials,
    private opts: ImapConnectorOptions,
  ) {
    this.provider = opts.provider;
    this.method = opts.method;
  }

  capabilities(): ConnectorCapabilities {
    return {
      idle: true,
      savesSentCopy: this.provider === "gmail" || this.provider === "proton_bridge" || this.method === "proton_bridge",
      threadIds: this.provider === "gmail",
      incremental: true,
    };
  }

  // --- connections -------------------------------------------------------

  private newClient(): ImapFlow {
    const c = this.creds;
    const client = new ImapFlow({
      host: c.imapHost,
      port: c.imapPort,
      secure: c.imapSecure,
      // Remote plain-port servers must upgrade (no silent downgrade); loopback test servers may not.
      doSTARTTLS: c.imapSecure || isLoopback(c.imapHost) ? undefined : true,
      auth: { user: c.user, pass: c.pass },
      tls: { rejectUnauthorized: !c.allowSelfSigned },
      logger: false,
    });
    // An unhandled 'error' event would crash the process (socket resets etc.).
    client.on("error", () => {
      if (this.client === client) this.client = null;
    });
    client.on("close", () => {
      if (this.client === client) this.client = null;
    });
    return client;
  }

  private async connect(): Promise<ImapFlow> {
    if (this.client?.usable) return this.client;
    if (this.connecting) return this.connecting;
    this.connecting = (async () => {
      const client = this.newClient();
      try {
        await client.connect();
      } catch (err) {
        throw imapErrorHint(this.provider, this.method, this.creds.imapHost, err);
      }
      this.client = client;
      return client;
    })();
    try {
      return await this.connecting;
    } finally {
      this.connecting = null;
    }
  }

  async close(): Promise<void> {
    const client = this.client;
    this.client = null;
    this.folderCache = null;
    if (client) await client.logout().catch(() => undefined);
  }

  private smtp() {
    const c = this.creds;
    return nodemailer.createTransport({
      host: c.smtpHost,
      port: c.smtpPort,
      secure: c.smtpSecure,
      requireTLS: c.smtpPort === 587 || (!c.smtpSecure && !isLoopback(c.smtpHost)),
      auth: { user: c.user, pass: c.pass },
      tls: { rejectUnauthorized: !c.allowSelfSigned },
    });
  }

  async verify(): Promise<{ address: string; aliases?: string[] }> {
    const client = this.newClient();
    try {
      await client.connect();
      await client.logout();
    } catch (err) {
      client.close();
      throw imapErrorHint(this.provider, this.method, this.creds.imapHost, err);
    }
    const transport = this.smtp();
    try {
      await transport.verify();
    } catch (err) {
      throw imapErrorHint(this.provider, this.method, this.creds.smtpHost, err);
    } finally {
      transport.close();
    }
    return { address: this.creds.user };
  }

  // --- folders -------------------------------------------------------------

  private async folderInfos(refresh = false): Promise<FolderInfo[]> {
    if (this.folderCache && !refresh) return this.folderCache;
    const client = await this.connect();
    this.folderCache = mapFolders(await client.list(), this.provider);
    return this.folderCache;
  }

  async listFolders(): Promise<{ path: string; folder: MailFolder; name: string }[]> {
    const infos = await this.folderInfos(true);
    return infos.map(({ path, folder, name }) => ({ path, folder, name }));
  }

  /** Path of a mapped folder; creates Archive/Drafts/Sent/Trash when the server has none. */
  private async folderPath(folder: MailFolder, create = true): Promise<string> {
    const found = (await this.folderInfos()).find((f) => f.folder === folder);
    if (found) return found.path;
    const name = CREATE_NAMES[folder];
    if (!create || !name || this.provider === "gmail") {
      throw new MailConnectError(`No ${folder} folder on the server.`, "Create the folder in your mail app.", "unknown");
    }
    const client = await this.connect();
    const res = await client.mailboxCreate(name);
    this.folderCache = null;
    return res.path;
  }

  private scopeOf(info: FolderInfo): SearchObject {
    return this.provider === "gmail" && info.allMail && info.folder === "archive"
      ? { gmraw: GMAIL_ARCHIVE_QUERY }
      : { all: true };
  }

  // --- sync ----------------------------------------------------------------

  private async searchUids(client: ImapFlow, query: SearchObject): Promise<number[]> {
    const res = await client.search(query, { uid: true });
    // `false` means the SEARCH failed; never treat that as "mailbox empty" (would delete everything).
    if (!Array.isArray(res)) throw new Error(`IMAP SEARCH failed in ${client.mailbox ? client.mailbox.path : "?"}`);
    return res;
  }

  async pullChanges(stateIn: Record<string, unknown>, opts: PullOptions): Promise<PullResult> {
    const prev = readSyncState(stateIn);
    const client = await this.connect();
    const infos = (await this.folderInfos(true))
      .filter((f) => SYNC_ORDER.includes(f.folder))
      .sort((a, b) => SYNC_ORDER.indexOf(a.folder) - SYNC_ORDER.indexOf(b.folder));
    const condstore = client.enabled.has("CONDSTORE");

    const added: RemoteMessage[] = [];
    const changed: RemoteChange[] = [];
    const removed: string[] = [];
    const work: FolderWork[] = [];

    // Phase 1: per folder — validity, new UIDs, deletions, flag changes, backfill candidates.
    for (const info of infos) {
      const lock = await client.getMailboxLock(info.path);
      try {
        const mb = client.mailbox;
        if (!mb) continue;
        const validity = mb.uidValidity.toString();
        const scope = this.scopeOf(info);
        let fs: ImapFolderState | undefined = prev[info.path];
        if (fs && fs.uidValidity !== validity) {
          // UIDVALIDITY changed: every UID we know is meaningless now. Start the folder over.
          for (const uid of expandUids(fs.uids)) removed.push(remoteIdOf(info.path, fs.uidValidity, uid));
          fs = undefined;
        }
        if (!fs) {
          const found = await this.searchUids(client, { ...scope, since: opts.since });
          const state: ImapFolderState = {
            uidValidity: validity,
            uidNext: mb.uidNext,
            highestModseq: mb.highestModseq?.toString(),
            uids: "",
            backfillBefore: found.length ? Math.max(...found) + 1 : undefined,
          };
          work.push({
            info,
            state,
            known: new Set(),
            pending: [],
            backfill: found.sort((a, b) => b - a),
            takePending: [],
            takeBackfill: [],
          });
          continue;
        }

        const known = new Set(expandUids(fs.uids));
        const pending = new Set(expandUids(fs.pending));
        // New mail since the last cycle. `N:*` always matches the last message, so filter.
        if (mb.uidNext > fs.uidNext) {
          const fresh = await this.searchUids(client, { ...scope, uid: `${fs.uidNext}:*` });
          for (const u of fresh) if (u >= fs.uidNext && !known.has(u)) pending.add(u);
        }
        // Deletions (expunged or moved away): diff against what is still there.
        const present = new Set(await this.searchUids(client, scope));
        for (const u of known) {
          if (!present.has(u)) {
            removed.push(remoteIdOf(info.path, validity, u));
            known.delete(u);
            if (fs.flags) delete fs.flags[u];
          }
        }
        for (const u of pending) if (!present.has(u)) pending.delete(u);
        // Gmail "archive" is a label view: archiving elsewhere adds old UIDs to the scope.
        if (scope.gmraw) {
          for (const u of await this.searchUids(client, { ...scope, since: opts.since })) {
            if (!known.has(u) && (fs.backfillBefore === undefined || u >= fs.backfillBefore)) pending.add(u);
          }
        }

        // Flag changes.
        const flagsMap = condstore ? undefined : { ...(fs.flags ?? {}) };
        if (condstore && mb.highestModseq !== undefined && fs.highestModseq !== undefined) {
          const since = BigInt(fs.highestModseq);
          if (mb.highestModseq > since) {
            const msgs = await client.fetchAll("1:*", { uid: true, flags: true }, { uid: true, changedSince: since });
            for (const m of msgs) {
              if (known.has(m.uid)) changed.push({ remoteId: remoteIdOf(info.path, validity, m.uid), ...flagsFromSet(m.flags) });
            }
          }
        } else if (!condstore && flagsMap && known.size) {
          const tail = [...known].sort((a, b) => a - b).slice(-FLAG_WINDOW);
          const msgs = await client.fetchAll(tail, { uid: true, flags: true }, { uid: true });
          for (const m of msgs) {
            const f = flagsFromSet(m.flags);
            const bits = flagBits(f);
            if (flagsMap[m.uid] !== bits) {
              changed.push({ remoteId: remoteIdOf(info.path, validity, m.uid), ...f });
              flagsMap[m.uid] = bits;
            }
          }
        }

        let backfill: number[] = [];
        if (fs.backfillBefore !== undefined && fs.backfillBefore > 1) {
          backfill = (
            await this.searchUids(client, { ...scope, since: opts.since, uid: `1:${fs.backfillBefore - 1}` })
          )
            .filter((u) => u < (fs.backfillBefore ?? 0) && !known.has(u))
            .sort((a, b) => b - a);
        }
        work.push({
          info,
          state: {
            uidValidity: validity,
            uidNext: Math.max(mb.uidNext, fs.uidNext),
            highestModseq: mb.highestModseq?.toString(),
            uids: compactUids(known),
            backfillBefore: backfill.length ? fs.backfillBefore : undefined,
            flags: flagsMap,
          },
          known,
          pending: [...pending].sort((a, b) => b - a),
          backfill,
          takePending: [],
          takeBackfill: [],
        });
      } finally {
        lock.release();
      }
    }

    // Budget: new mail first (inbox → trash), then older mail of the first-sync window.
    let budget = Math.max(0, opts.maxMessages);
    for (const w of work) {
      w.takePending = w.pending.slice(0, budget);
      budget -= w.takePending.length;
    }
    for (const w of work) {
      w.takeBackfill = w.backfill.slice(0, budget);
      budget -= w.takeBackfill.length;
    }

    // Phase 2: fetch full messages.
    let more = false;
    const next: Record<string, ImapFolderState> = {};
    for (const w of work) {
      const want = [...w.takePending, ...w.takeBackfill];
      if (want.length) {
        const lock = await client.getMailboxLock(w.info.path);
        try {
          const msgs: FetchMessageObject[] = await client.fetchAll(
            want,
            { uid: true, flags: true, source: true, internalDate: true, threadId: true, labels: true },
            { uid: true },
          );
          // FETCH answers in mailbox order; hand them over newest first, like we picked them.
          msgs.sort((a, b) => b.uid - a.uid);
          for (const m of msgs) {
            if (!m.source) continue;
            const flags = flagsFromSet(m.flags);
            added.push({
              remoteId: remoteIdOf(w.info.path, w.state.uidValidity, m.uid),
              folder: w.info.folder,
              labels: [w.info.path, ...(m.labels ? [...m.labels] : [])],
              providerThreadId: m.threadId ?? null,
              flags,
              raw: m.source,
            });
            w.known.add(m.uid);
            if (!condstore) {
              w.state.flags = w.state.flags ?? {};
              w.state.flags[m.uid] = flagBits(flags);
            }
          }
        } finally {
          lock.release();
        }
      }
      const restPending = w.pending.slice(w.takePending.length);
      const restBackfill = w.backfill.slice(w.takeBackfill.length);
      if (w.takeBackfill.length) {
        w.state.backfillBefore = restBackfill.length ? Math.min(...w.takeBackfill) : undefined;
      } else if (!restBackfill.length) {
        w.state.backfillBefore = undefined;
      }
      w.state.uids = compactUids(w.known);
      w.state.pending = restPending.length ? compactUids(restPending) : undefined;
      if (w.state.flags) {
        const keep = new Set([...w.known].sort((a, b) => a - b).slice(-FLAG_WINDOW));
        w.state.flags = Object.fromEntries(Object.entries(w.state.flags).filter(([u]) => keep.has(Number(u))));
      }
      if (restPending.length || restBackfill.length) more = true;
      next[w.info.path] = w.state;
    }

    const state: ImapSyncState = { kind: "imap", folders: next };
    return { added, changed, removed, state, more };
  }

  // --- single messages -----------------------------------------------------

  /** Groups remote ids by folder path + uidValidity. */
  private group(remoteIds: string[]): Map<string, { path: string; uidValidity: string; uids: number[]; ids: string[] }> {
    const groups = new Map<string, { path: string; uidValidity: string; uids: number[]; ids: string[] }>();
    for (const id of remoteIds) {
      const { path, uidValidity, uid } = parseRemoteId(id);
      const key = `${path}\u0000${uidValidity}`;
      const g = groups.get(key) ?? { path, uidValidity, uids: [], ids: [] };
      g.uids.push(uid);
      g.ids.push(id);
      groups.set(key, g);
    }
    return groups;
  }

  async fetchRaw(remoteId: string): Promise<Buffer> {
    const { path, uidValidity, uid } = parseRemoteId(remoteId);
    const client = await this.connect();
    const lock = await client.getMailboxLock(path);
    try {
      if (!client.mailbox || client.mailbox.uidValidity.toString() !== uidValidity) {
        throw new Error(`Message ${remoteId} no longer exists (UIDVALIDITY changed)`);
      }
      const dl = await client.download(String(uid), undefined, { uid: true });
      if (!dl.content) throw new Error(`Message ${remoteId} not found`);
      const chunks: Buffer[] = [];
      for await (const chunk of dl.content) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      return Buffer.concat(chunks);
    } finally {
      lock.release();
    }
  }

  async setFlags(remoteIds: string[], flags: { seen?: boolean; flagged?: boolean }): Promise<void> {
    const client = await this.connect();
    for (const g of this.group(remoteIds).values()) {
      const lock = await client.getMailboxLock(g.path);
      try {
        if (!client.mailbox || client.mailbox.uidValidity.toString() !== g.uidValidity) continue;
        const add: string[] = [];
        const remove: string[] = [];
        if (flags.seen !== undefined) (flags.seen ? add : remove).push("\\Seen");
        if (flags.flagged !== undefined) (flags.flagged ? add : remove).push("\\Flagged");
        if (add.length) await client.messageFlagsAdd(g.uids, add, { uid: true });
        if (remove.length) await client.messageFlagsRemove(g.uids, remove, { uid: true });
      } finally {
        lock.release();
      }
    }
  }

  private async uidValidityOf(client: ImapFlow, path: string, given?: bigint): Promise<string | null> {
    if (given !== undefined) return given.toString();
    const st = await client.status(path, { uidValidity: true });
    return st && st.uidValidity !== undefined ? st.uidValidity.toString() : null;
  }

  async move(remoteIds: string[], to: MailFolder): Promise<Record<string, string>> {
    const client = await this.connect();
    const target = await this.folderPath(to);
    const infos = await this.folderInfos();
    const map: Record<string, string> = {};
    for (const g of this.group(remoteIds).values()) {
      if (g.path === target) continue;
      const source = infos.find((f) => f.path === g.path);
      const lock = await client.getMailboxLock(g.path);
      try {
        if (!client.mailbox || client.mailbox.uidValidity.toString() !== g.uidValidity) continue;
        // Gmail: MOVE out of All Mail deletes the message everywhere; to un-archive, COPY
        // (= add the label). Trash/Spam use MOVE, which is Gmail's documented way to delete.
        const gmailUnarchive =
          this.provider === "gmail" && source?.allMail === true && to !== "trash" && to !== "spam";
        const res = gmailUnarchive
          ? await client.messageCopy(g.uids, target, { uid: true })
          : await client.messageMove(g.uids, target, { uid: true });
        if (!res) throw new Error(`Moving ${g.uids.length} message(s) from ${g.path} to ${target} failed`);
        if (res.uidMap?.size) {
          const validity = await this.uidValidityOf(client, target, res.uidValidity);
          if (!validity) continue;
          for (const [oldUid, newUid] of res.uidMap) {
            map[remoteIdOf(g.path, g.uidValidity, oldUid)] = remoteIdOf(target, validity, newUid);
          }
        }
      } finally {
        lock.release();
      }
    }
    return map;
  }

  async trash(remoteIds: string[]): Promise<void> {
    await this.move(remoteIds, "trash");
  }

  /** APPEND and work out the new remote id (APPENDUID, else search by Message-ID). */
  private async appendTo(path: string, raw: Buffer, flags: string[]): Promise<string | null> {
    const client = await this.connect();
    const res = await client.append(path, raw, flags);
    if (!res) throw new Error(`APPEND to ${path} failed`);
    if (res.uid) {
      const validity = await this.uidValidityOf(client, path, res.uidValidity);
      return validity ? remoteIdOf(path, validity, res.uid) : null;
    }
    const messageId = headerMessageId(raw);
    if (!messageId) return null;
    const lock = await client.getMailboxLock(path);
    try {
      const uids = await this.searchUids(client, { header: { "message-id": messageId } });
      if (!uids.length || !client.mailbox) return null;
      return remoteIdOf(path, client.mailbox.uidValidity, Math.max(...uids));
    } finally {
      lock.release();
    }
  }

  async send(raw: Buffer, meta: SendMeta): Promise<{ remoteId?: string | null }> {
    const transport = this.smtp();
    try {
      await transport.sendMail({ envelope: { from: meta.from, to: meta.recipients }, raw });
    } catch (err) {
      throw imapErrorHint(this.provider, this.method, this.creds.smtpHost, err);
    } finally {
      transport.close();
    }
    if (this.capabilities().savesSentCopy) return { remoteId: null };
    // iCloud / generic SMTP do not keep a copy: put one into Sent ourselves.
    // The mail is already out, so a failing APPEND must not fail the send.
    try {
      const sent = await this.folderPath("sent");
      return { remoteId: await this.appendTo(sent, raw, ["\\Seen"]) };
    } catch {
      return { remoteId: null };
    }
  }

  async saveDraft(raw: Buffer, previousDraftId?: string | null): Promise<{ draftId: string }> {
    const drafts = await this.folderPath("drafts");
    const draftId = await this.appendTo(drafts, raw, ["\\Draft", "\\Seen"]);
    if (!draftId) throw new Error("Draft saved, but the server did not report its UID");
    if (previousDraftId && previousDraftId !== draftId) {
      // Best effort: the new draft is saved; a stale copy is only cosmetic.
      await this.deleteDraft(previousDraftId).catch(() => undefined);
    }
    return { draftId };
  }

  async deleteDraft(draftId: string): Promise<void> {
    const { path, uidValidity, uid } = parseRemoteId(draftId);
    const client = await this.connect();
    const lock = await client.getMailboxLock(path);
    try {
      if (!client.mailbox || client.mailbox.uidValidity.toString() !== uidValidity) return;
      await client.messageDelete([uid], { uid: true });
    } finally {
      lock.release();
    }
  }

  // --- push ------------------------------------------------------------------

  async watch(onChange: () => void): Promise<() => Promise<void>> {
    let stopped = false;
    let client: ImapFlow | null = null;
    let debounce: ReturnType<typeof setTimeout> | null = null;
    let retry: ReturnType<typeof setTimeout> | null = null;

    const fire = () => {
      if (debounce) clearTimeout(debounce);
      debounce = setTimeout(() => {
        debounce = null;
        if (!stopped) onChange();
      }, WATCH_DEBOUNCE_MS);
    };
    const scheduleRestart = () => {
      if (stopped || retry) return;
      retry = setTimeout(() => {
        retry = null;
        start().catch(scheduleRestart);
      }, WATCH_RETRY_MS);
    };
    const start = async () => {
      const c = this.newClient();
      c.on("exists", fire);
      c.on("flags", fire);
      c.on("expunge", fire);
      c.on("close", () => {
        if (client === c) client = null;
        scheduleRestart();
      });
      await c.connect();
      // An open mailbox + no commands = imapflow sends IDLE on its own.
      await c.mailboxOpen("INBOX");
      client = c;
      if (stopped) await c.logout().catch(() => undefined);
    };

    try {
      await start();
    } catch (err) {
      stopped = true;
      if (retry) clearTimeout(retry);
      throw imapErrorHint(this.provider, this.method, this.creds.imapHost, err);
    }

    return async () => {
      stopped = true;
      if (debounce) clearTimeout(debounce);
      if (retry) clearTimeout(retry);
      const c = client;
      client = null;
      if (c) await c.logout().catch(() => undefined);
    };
  }
}
