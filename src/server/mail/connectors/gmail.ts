// Gmail API v1 connector (VITA-127). remoteId = Gmail message id, labels = Gmail label ids.
//
// Sync, gentle on Gmail's per-user quota (250 units/user/second; messages.get and messages.list
// cost 5, history.list 2) — see docs/mail/sync.md:
// - First import ("backfill"): messages.list `after:<since>` newest first, one page (≤100 ids) per
//   pullChanges call, bodies fetched 4 at a time through a per-account unit bucket. The cursor
//   (page token + ids of the current page not fetched yet) is returned after every page, so a crash
//   or a rate limit resumes exactly where it stopped. The profile historyId is recorded when the
//   backfill starts; once it is done, history.list takes over (incremental).
// - Older mail on demand: when the first-sync window setting is raised later, the missing range
//   (`after:<new since> before:<covered>`) is backfilled the same way after each incremental pass.
// - Rate limits (429, 403 rateLimitExceeded / userRateLimitExceeded / "Quota exceeded") return what
//   was fetched so far plus `throttled`; the engine pauses the account and resumes later.
import type { MailFolder } from "@/db/schema/mail";
import {
  ProviderHttpError,
  RECONNECT_HINT,
  chunk,
  isRateLimited,
  mapLimit,
  readApiError,
  refreshToken,
  retryEnv,
  fetchWithRetry,
  type ApiErrorInfo,
} from "./oauth";
import {
  MailConnectError,
  type ConnectorCapabilities,
  type CredentialSaver,
  type MailConnector,
  type OAuthCredentials,
  type PullOptions,
  type PullResult,
  type RemoteChange,
  type RemoteFlags,
  type RemoteMessage,
  type SendMeta,
} from "./types";

const API = "https://gmail.googleapis.com/gmail/v1/users/me";
const SKEW_MS = 60_000;
/** Parallel messages.get calls. */
const CONCURRENCY = 4;
/** Ids per messages.list page during the backfill (one page = one saved cursor). */
const PAGE_SIZE = 100;
/** Messages fetched per batch; a rate limit loses at most one batch of work. */
const BATCH = 10;
/** One day of overlap before treating the window setting as "raised". */
const DAY_S = 86_400;

/** Gmail quota units per method (developers.google.com/gmail/api/reference/quota). */
const COST = { get: 5, list: 5, history: 2, profile: 1, labels: 1, batchModify: 50, send: 100, draft: 15, trash: 5 } as const;

/**
 * Token bucket in Gmail quota units, one per account and process. Gmail allows 250 units per user
 * per second (moving average); we stay at 100/s sustained (≈20 messages/s) with a 200-unit burst,
 * which leaves room for the outbox and the web app on the same account.
 */
export class UnitBucket {
  private tokens: number;
  private at: number;
  constructor(
    private readonly ratePerSec = 100,
    private readonly burst = 200,
  ) {
    this.tokens = burst;
    this.at = retryEnv.now();
  }
  async take(units: number): Promise<void> {
    for (;;) {
      const now = retryEnv.now();
      this.tokens = Math.min(this.burst, this.tokens + (Math.max(0, now - this.at) / 1000) * this.ratePerSec);
      this.at = now;
      if (this.tokens >= units) {
        this.tokens -= units;
        return;
      }
      await retryEnv.sleep(Math.ceil(((units - this.tokens) / this.ratePerSec) * 1000));
    }
  }
}
const buckets = new Map<number, UnitBucket>();
function bucketFor(accountId: number): UnitBucket {
  let b = buckets.get(accountId);
  if (!b) buckets.set(accountId, (b = new UnitBucket()));
  return b;
}

type Query = Record<string, string | number | string[] | undefined>;
type ReqInit = { method?: string; query?: Query; body?: unknown; cost?: number };

type GmailMessage = { id: string; threadId?: string; labelIds?: string[]; raw?: string; historyId?: string };
type HistoryRecord = {
  id: string;
  messagesAdded?: { message: GmailMessage }[];
  messagesDeleted?: { message: GmailMessage }[];
  labelsAdded?: { message: GmailMessage; labelIds?: string[] }[];
  labelsRemoved?: { message: GmailMessage; labelIds?: string[] }[];
};

/** One messages.list walk over a date range. */
export type GmailBackfill = {
  /** epoch seconds: `after:` */
  after: number;
  /** epoch seconds: `before:` (older-mail backfill only) */
  before?: number;
  /** Page token of the next page; null = the last page was listed; absent = nothing listed yet. */
  next?: string | null;
  /** Ids of the listed page not fetched yet. */
  ids?: string[];
};

/** Sync cursor stored in mail_accounts.sync_state. */
export type GmailSyncState = {
  /** Set once the first import completed: history.list starts here. */
  historyId?: string;
  /** First import in progress: historyId recorded when it began. */
  pendingHistoryId?: string;
  /** First import in progress. */
  backfill?: GmailBackfill;
  /** epoch seconds: mail after this is imported (the window the first import covered). */
  coveredAfter?: number;
  /** Older mail being imported after the window setting was raised. */
  older?: GmailBackfill;
  /** Incremental: ids seen as added but not fetched yet (maxMessages / rate limit). */
  pendingAdds?: string[];
  /** Incremental: ids with label changes not fetched yet (rate limit). */
  pendingChanges?: string[];
};

export function folderFromLabels(labels: string[]): MailFolder {
  const l = new Set(labels);
  if (l.has("SPAM")) return "spam";
  if (l.has("TRASH")) return "trash";
  if (l.has("DRAFT")) return "drafts";
  if (l.has("INBOX")) return "inbox";
  if (l.has("SENT")) return "sent";
  return "archive";
}

export function flagsFromLabels(labels: string[]): RemoteFlags {
  return { seen: !labels.includes("UNREAD"), flagged: labels.includes("STARRED"), answered: false };
}

const SYSTEM_FOLDERS: Record<string, MailFolder> = {
  INBOX: "inbox",
  SENT: "sent",
  DRAFT: "drafts",
  SPAM: "spam",
  TRASH: "trash",
};

export const GMAIL_HINTS = {
  quota: "Paused by Gmail for a minute (rate limit); the import continues on its own",
  daily: "The Gmail API daily limit of your Google Cloud project is used up; sync continues later on its own",
  revoked: RECONNECT_HINT.google,
  scopes: "Google did not grant mail access: reconnect Google in Settings › Connections and allow Gmail (read, organise and send)",
  apiDisabled:
    "Enable the Gmail API in your Google Cloud project (APIs & Services › Library › Gmail API), then press Sync now; no reconnect needed",
  noMailbox: "This Google account has no Gmail mailbox, or a Workspace admin switched Gmail off for it",
  policy: "Your Google Workspace admin does not allow this app to access Gmail",
} as const;

/** Maps a Gmail API error to a ProviderHttpError with an accurate code and hint. */
export function classifyGmailError(info: ApiErrorInfo): ProviderHttpError {
  const message = `Gmail API ${info.status}: ${info.message}`;
  const reasons = new Set(info.reasons);
  const err = (hint: string, code: MailConnectError["code"]) => new ProviderHttpError(message, hint, code, info.status);
  if (isRateLimited(info)) {
    const e = err(GMAIL_HINTS.quota, "quota");
    e.retryAfterMs = info.retryAfterMs;
    return e;
  }
  if (reasons.has("dailyLimitExceeded")) {
    const e = err(GMAIL_HINTS.daily, "quota");
    e.retryAfterMs = info.retryAfterMs ?? 3600_000;
    return e;
  }
  if (info.status === 401) return err(GMAIL_HINTS.revoked, "auth");
  if (
    reasons.has("accessNotConfigured") ||
    reasons.has("SERVICE_DISABLED") ||
    /has not been used in project|API .*is disabled|is not enabled/i.test(info.message)
  ) {
    return err(GMAIL_HINTS.apiDisabled, "setup");
  }
  if (
    reasons.has("insufficientPermissions") ||
    reasons.has("ACCESS_TOKEN_SCOPE_INSUFFICIENT") ||
    /insufficient (authentication )?scopes|insufficient permission/i.test(info.message)
  ) {
    return err(GMAIL_HINTS.scopes, "auth");
  }
  if (reasons.has("domainPolicy")) return err(GMAIL_HINTS.policy, "setup");
  if (/mail service not enabled/i.test(info.message)) return err(GMAIL_HINTS.noMailbox, "setup");
  if (info.status >= 500) return err("Gmail is temporarily unavailable; sync retries on its own", "network");
  return err("The Gmail API rejected the request", "unknown");
}

const isQuota = (e: unknown): e is MailConnectError => e instanceof MailConnectError && e.code === "quota";

function readBackfill(v: unknown): GmailBackfill | undefined {
  if (!v || typeof v !== "object") return undefined;
  const o = v as Record<string, unknown>;
  if (typeof o.after !== "number") return undefined;
  return {
    after: o.after,
    before: typeof o.before === "number" ? o.before : undefined,
    next: typeof o.next === "string" || o.next === null ? o.next : undefined,
    ids: Array.isArray(o.ids) ? o.ids.filter((x): x is string => typeof x === "string") : undefined,
  };
}

function readState(s: Record<string, unknown>): GmailSyncState {
  const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);
  const ids = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : undefined);
  // Older cursors kept a bare `pageToken` whose `after:` query was not pinned: that walk restarts
  // (already imported messages are matched by id, so nothing is duplicated).
  return {
    historyId: str(s.historyId),
    pendingHistoryId: str(s.pendingHistoryId),
    backfill: readBackfill(s.backfill),
    coveredAfter: typeof s.coveredAfter === "number" ? s.coveredAfter : undefined,
    older: readBackfill(s.older),
    pendingAdds: ids(s.pendingAdds),
    pendingChanges: ids(s.pendingChanges),
  };
}

function clean(s: GmailSyncState): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(s).filter(([, v]) => v !== undefined && !(Array.isArray(v) && v.length === 0)),
  );
}

const secs = (d: Date) => Math.floor(d.getTime() / 1000);

export class GmailConnector implements MailConnector {
  readonly provider = "gmail" as const;
  readonly method = "gmail_api" as const;
  private creds: OAuthCredentials;
  private readonly opts: { accountId: number; address: string; onCredentials: CredentialSaver };
  private readonly bucket: UnitBucket;

  constructor(
    creds: OAuthCredentials,
    opts: { accountId: number; address: string; onCredentials: CredentialSaver; bucket?: UnitBucket },
  ) {
    this.creds = creds;
    this.opts = opts;
    this.bucket = opts.bucket ?? bucketFor(opts.accountId);
  }

  capabilities(): ConnectorCapabilities {
    return { idle: false, savesSentCopy: true, threadIds: true, incremental: true };
  }

  // ------------------------------------------------------------------ HTTP

  private async token(force: boolean): Promise<string> {
    if (force || this.creds.expiresAt - SKEW_MS <= Date.now()) {
      this.creds = await refreshToken("google", this.creds.refreshToken);
      await this.opts.onCredentials(this.creds);
    }
    return this.creds.accessToken;
  }

  /** Current access token (refreshes when it expires soon), e.g. for the People API (contacts). */
  async accessToken(force = false): Promise<string> {
    return this.token(force);
  }

  private async request(path: string, init: ReqInit = {}): Promise<Response> {
    const url = new URL(`${API}/${path}`);
    for (const [k, v] of Object.entries(init.query ?? {})) {
      if (v === undefined) continue;
      for (const x of Array.isArray(v) ? v : [v]) url.searchParams.append(k, String(x));
    }
    await this.bucket.take(init.cost ?? COST.get);
    for (let attempt = 0; attempt < 2; attempt++) {
      const token = await this.token(attempt === 1);
      const headers: Record<string, string> = { Authorization: `Bearer ${token}`, Accept: "application/json" };
      if (init.body !== undefined) headers["Content-Type"] = "application/json";
      const res = await fetchWithRetry(url.toString(), {
        method: init.method ?? "GET",
        headers,
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
      });
      if (res.status === 401 && attempt === 0) continue;
      if (!res.ok) throw classifyGmailError(await readApiError(res));
      return res;
    }
    throw new MailConnectError("Gmail rejected the access token", GMAIL_HINTS.revoked, "auth");
  }

  private async json<T>(path: string, init: ReqInit = {}): Promise<T> {
    const res = await this.request(path, init);
    const text = await res.text();
    return (text ? JSON.parse(text) : {}) as T;
  }

  private static is404(e: unknown): boolean {
    return e instanceof ProviderHttpError && e.status === 404;
  }

  // ------------------------------------------------------------- account

  async verify(): Promise<{ address: string; aliases?: string[] }> {
    const profile = await this.json<{ emailAddress?: string }>("profile", { cost: COST.profile });
    if (!profile.emailAddress) throw new MailConnectError("Gmail returned no address", RECONNECT_HINT.google, "auth");
    const address = profile.emailAddress.toLowerCase();
    let aliases: string[] = [];
    try {
      const sendAs = await this.json<{ sendAs?: { sendAsEmail?: string }[] }>("settings/sendAs", { cost: COST.labels });
      aliases = (sendAs.sendAs ?? [])
        .map((s) => s.sendAsEmail?.toLowerCase())
        .filter((a): a is string => !!a && a !== address);
    } catch {
      // aliases are optional
    }
    return { address, aliases };
  }

  async listFolders(): Promise<{ path: string; folder: MailFolder; name: string }[]> {
    const res = await this.json<{ labels?: { id: string; name: string; type?: string }[] }>("labels", { cost: COST.labels });
    const out: { path: string; folder: MailFolder; name: string }[] = [];
    for (const l of res.labels ?? []) {
      if (SYSTEM_FOLDERS[l.id]) out.push({ path: l.id, folder: SYSTEM_FOLDERS[l.id], name: l.name });
      else if (l.type === "user") out.push({ path: l.id, folder: "other", name: l.name });
    }
    // Gmail has no archive label: archived = no INBOX label.
    out.push({ path: "ARCHIVE", folder: "archive", name: "Archive" });
    return out;
  }

  // ---------------------------------------------------------------- sync

  private async getRaw(id: string): Promise<RemoteMessage | null> {
    try {
      const m = await this.json<GmailMessage>(`messages/${encodeURIComponent(id)}`, { query: { format: "raw" }, cost: COST.get });
      if (!m.raw) return null;
      const labels = m.labelIds ?? [];
      return {
        remoteId: m.id,
        folder: folderFromLabels(labels),
        labels,
        providerThreadId: m.threadId ?? null,
        flags: flagsFromLabels(labels),
        raw: Buffer.from(m.raw, "base64url"),
      };
    } catch (e) {
      if (GmailConnector.is404(e)) return null; // deleted meanwhile
      throw e;
    }
  }

  private async getLabels(id: string): Promise<string[] | null> {
    try {
      const m = await this.json<GmailMessage>(`messages/${encodeURIComponent(id)}`, { query: { format: "minimal" }, cost: COST.get });
      return m.labelIds ?? [];
    } catch (e) {
      if (GmailConnector.is404(e)) return null;
      throw e;
    }
  }

  /**
   * Runs `fn` over `ids` in small batches. Stops at the first rate limit: returns the results so far,
   * the ids not done yet and the quota error.
   */
  private async inBatches<R>(ids: string[], fn: (id: string) => Promise<R>) {
    const done: R[] = [];
    const parts = chunk(ids, BATCH);
    for (let i = 0; i < parts.length; i++) {
      try {
        done.push(...(await mapLimit(parts[i], CONCURRENCY, fn)));
      } catch (e) {
        if (!isQuota(e)) throw e;
        return { done, rest: parts.slice(i).flat(), quota: e };
      }
    }
    return { done, rest: [] as string[], quota: null };
  }

  async pullChanges(stateIn: Record<string, unknown>, opts: PullOptions): Promise<PullResult> {
    const state = readState(stateIn);
    return state.historyId ? this.incremental(state, opts) : this.firstImport(state, opts);
  }

  /**
   * One step of a backfill walk: list the next page if the current one is done, then fetch up to
   * `max` of its messages. Returns the updated walk (finished when `next === null` and no ids left).
   */
  private async backfillStep(job: GmailBackfill, max: number) {
    const walk: GmailBackfill = { ...job, ids: [...(job.ids ?? [])] };
    if (!walk.ids!.length && walk.next !== null) {
      const q = `after:${walk.after}${walk.before !== undefined ? ` before:${walk.before}` : ""}`;
      // Newest first (Gmail's order), so the inbox fills from the top.
      const page = await this.json<{ messages?: { id: string }[]; nextPageToken?: string }>("messages", {
        query: { q, maxResults: Math.min(PAGE_SIZE, max), pageToken: walk.next ?? undefined },
        cost: COST.list,
      });
      walk.ids = (page.messages ?? []).map((m) => m.id);
      walk.next = page.nextPageToken ?? null;
    }
    const now = walk.ids!.slice(0, max);
    const later = walk.ids!.slice(max);
    const r = await this.inBatches(now, (id) => this.getRaw(id));
    walk.ids = [...r.rest, ...later];
    const added = r.done.filter((m): m is RemoteMessage => !!m);
    const finished = walk.next === null && walk.ids.length === 0;
    return { added, walk, finished, quota: r.quota };
  }

  private static throttled(e: MailConnectError) {
    return { retryAfterMs: e.retryAfterMs ?? null, message: `${e.message} — ${e.hint}` };
  }

  private async firstImport(state: GmailSyncState, opts: PullOptions): Promise<PullResult> {
    const pendingHistoryId =
      state.pendingHistoryId ??
      (await this.json<{ historyId?: string }>("profile", { cost: COST.profile })).historyId ??
      undefined;
    // The date range is pinned when the walk starts: page tokens belong to one query.
    const job = state.backfill ?? { after: secs(opts.since) };
    const step = await this.backfillStep(job, Math.max(1, opts.maxMessages));
    const none = { changed: [], removed: [] };
    if (step.finished) {
      return { added: step.added, ...none, state: clean({ historyId: pendingHistoryId, coveredAfter: job.after }), more: false };
    }
    return {
      added: step.added,
      ...none,
      state: clean({ pendingHistoryId, backfill: step.walk }),
      more: true,
      ...(step.quota ? { throttled: GmailConnector.throttled(step.quota) } : {}),
    };
  }

  private async incremental(state: GmailSyncState, opts: PullOptions): Promise<PullResult> {
    // Latest event per message id, in history order.
    const status = new Map<string, "added" | "deleted" | "changed">();
    for (const id of state.pendingAdds ?? []) status.set(id, "added");
    for (const id of state.pendingChanges ?? []) if (!status.has(id)) status.set(id, "changed");
    let historyId = state.historyId!;
    let pageToken: string | undefined;
    try {
      do {
        const page = await this.json<{ history?: HistoryRecord[]; historyId?: string; nextPageToken?: string }>(
          "history",
          {
            query: {
              startHistoryId: state.historyId,
              historyTypes: ["messageAdded", "messageDeleted", "labelAdded", "labelRemoved"],
              maxResults: 500,
              pageToken,
            },
            cost: COST.history,
          },
        );
        for (const h of page.history ?? []) {
          for (const a of h.messagesAdded ?? []) status.set(a.message.id, "added");
          for (const d of h.messagesDeleted ?? []) status.set(d.message.id, "deleted");
          for (const l of [...(h.labelsAdded ?? []), ...(h.labelsRemoved ?? [])]) {
            const cur = status.get(l.message.id);
            if (!cur) status.set(l.message.id, "changed");
          }
        }
        if (page.historyId) historyId = page.historyId;
        pageToken = page.nextPageToken;
      } while (pageToken);
    } catch (e) {
      // History expired (or the start id is invalid): start over with a full resync.
      if (GmailConnector.is404(e)) return { added: [], changed: [], removed: [], state: {}, more: true };
      throw e; // a rate limit here loses nothing: the same history is read again later
    }

    const addIds: string[] = [];
    const changeIds: string[] = [];
    const removed: string[] = [];
    for (const [id, s] of status) {
      if (s === "added") addIds.push(id);
      else if (s === "deleted") removed.push(id);
      else changeIds.push(id);
    }

    const max = Math.max(1, opts.maxMessages);
    const adds = await this.inBatches(addIds.slice(0, max), (id) => this.getRaw(id));
    const added = adds.done.filter((m): m is RemoteMessage => !!m);
    const pendingAdds = [...adds.rest, ...addIds.slice(max)];

    const changed: RemoteChange[] = [];
    let pendingChanges: string[] = changeIds;
    let quota = adds.quota;
    if (!quota) {
      const labels = await this.inBatches(changeIds, async (id) => [id, await this.getLabels(id)] as const);
      for (const [id, l] of labels.done) {
        if (!l) {
          removed.push(id);
          continue;
        }
        const f = flagsFromLabels(l);
        changed.push({ remoteId: id, seen: f.seen, flagged: f.flagged, folder: folderFromLabels(l), labels: l });
      }
      pendingChanges = labels.rest;
      quota = labels.quota;
    }

    // Older mail on demand: the window setting was raised after the first import.
    let coveredAfter = state.coveredAfter ?? secs(opts.since); // cursors from before this existed
    let older = state.older;
    const wantAfter = secs(opts.since);
    if (!older && wantAfter < coveredAfter - DAY_S) older = { after: wantAfter, before: coveredAfter };
    if (older && !quota && added.length < max) {
      const step = await this.backfillStep(older, max - added.length);
      added.push(...step.added);
      quota = step.quota;
      if (step.finished) {
        coveredAfter = older.after;
        older = undefined;
      } else older = step.walk;
    }

    return {
      added,
      changed,
      removed,
      state: clean({ historyId, coveredAfter, older, pendingAdds, pendingChanges }),
      more: pendingAdds.length > 0 || pendingChanges.length > 0 || !!older,
      ...(quota ? { throttled: GmailConnector.throttled(quota) } : {}),
    };
  }

  async fetchRaw(remoteId: string): Promise<Buffer> {
    const m = await this.getRaw(remoteId);
    if (!m) throw new MailConnectError("Message not found in Gmail", "It was deleted in Gmail", "unknown");
    return m.raw;
  }

  // ------------------------------------------------------------- actions

  private async modify(ids: string[], addLabelIds: string[], removeLabelIds: string[]) {
    if (!ids.length || (!addLabelIds.length && !removeLabelIds.length)) return;
    for (const part of chunk(ids, 1000)) {
      await this.request("messages/batchModify", {
        method: "POST",
        cost: COST.batchModify,
        body: { ids: part, addLabelIds, removeLabelIds },
      });
    }
  }

  async setFlags(remoteIds: string[], flags: { seen?: boolean; flagged?: boolean }): Promise<void> {
    const add: string[] = [];
    const remove: string[] = [];
    if (flags.seen !== undefined) (flags.seen ? remove : add).push("UNREAD");
    if (flags.flagged !== undefined) (flags.flagged ? add : remove).push("STARRED");
    await this.modify(remoteIds, add, remove);
  }

  async move(remoteIds: string[], to: MailFolder): Promise<void> {
    switch (to) {
      case "inbox":
        return this.modify(remoteIds, ["INBOX"], ["SPAM", "TRASH"]);
      case "archive":
        return this.modify(remoteIds, [], ["INBOX", "SPAM", "TRASH"]);
      case "spam":
        return this.modify(remoteIds, ["SPAM"], ["INBOX"]);
      case "trash":
        return this.trash(remoteIds);
      default:
        throw new MailConnectError(`Cannot move messages to ${to} in Gmail`, "Pick Inbox, Archive, Spam or Trash", "unknown");
    }
  }

  async trash(remoteIds: string[]): Promise<void> {
    await mapLimit(remoteIds, CONCURRENCY, async (id) => {
      try {
        await this.request(`messages/${encodeURIComponent(id)}/trash`, { method: "POST", cost: COST.trash });
      } catch (e) {
        if (!GmailConnector.is404(e)) throw e;
      }
    });
  }

  async send(raw: Buffer, meta: SendMeta): Promise<{ remoteId?: string | null }> {
    const body: { raw: string; threadId?: string } = { raw: raw.toString("base64url") };
    if (meta.providerThreadId) body.threadId = meta.providerThreadId;
    const res = await this.json<{ id?: string }>("messages/send", { method: "POST", body, cost: COST.send });
    return { remoteId: res.id ?? null };
  }

  async saveDraft(raw: Buffer, previousDraftId?: string | null): Promise<{ draftId: string }> {
    const body = { message: { raw: raw.toString("base64url") } };
    if (previousDraftId) {
      try {
        const res = await this.json<{ id: string }>(`drafts/${encodeURIComponent(previousDraftId)}`, {
          method: "PUT",
          body,
          cost: COST.draft,
        });
        return { draftId: res.id };
      } catch (e) {
        if (!GmailConnector.is404(e)) throw e; // draft gone: create a new one
      }
    }
    const res = await this.json<{ id: string }>("drafts", { method: "POST", body, cost: COST.draft });
    return { draftId: res.id };
  }

  async deleteDraft(draftId: string): Promise<void> {
    try {
      await this.request(`drafts/${encodeURIComponent(draftId)}`, { method: "DELETE", cost: COST.draft });
    } catch (e) {
      if (!GmailConnector.is404(e)) throw e;
    }
  }
}
