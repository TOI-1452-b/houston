// Gmail API v1 connector (VITA-127). remoteId = Gmail message id, labels = Gmail label ids.
// Sync: first run lists `after:<since>` (resumable via pageToken), then history.list from
// the profile historyId recorded at the start of the first run.
import type { MailFolder } from "@/db/schema/mail";
import {
  ProviderHttpError,
  RECONNECT_HINT,
  chunk,
  errorMessage,
  fetchWithRetry,
  mapLimit,
  refreshToken,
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
const CONCURRENCY = 8;

type Query = Record<string, string | number | string[] | undefined>;

type GmailMessage = { id: string; threadId?: string; labelIds?: string[]; raw?: string; historyId?: string };
type HistoryRecord = {
  id: string;
  messagesAdded?: { message: GmailMessage }[];
  messagesDeleted?: { message: GmailMessage }[];
  labelsAdded?: { message: GmailMessage; labelIds?: string[] }[];
  labelsRemoved?: { message: GmailMessage; labelIds?: string[] }[];
};

/** Sync cursor stored in mail_accounts.sync_state. */
export type GmailSyncState = {
  /** Set once the first sync completed: history.list starts here. */
  historyId?: string;
  /** First sync in progress: historyId recorded when it began. */
  pendingHistoryId?: string;
  /** First sync in progress: messages.list page to resume from. */
  pageToken?: string;
  /** Incremental: ids seen as added but not fetched yet (maxMessages). */
  pendingAdds?: string[];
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

function readState(s: Record<string, unknown>): GmailSyncState {
  const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);
  return {
    historyId: str(s.historyId),
    pendingHistoryId: str(s.pendingHistoryId),
    pageToken: str(s.pageToken),
    pendingAdds: Array.isArray(s.pendingAdds) ? s.pendingAdds.filter((x): x is string => typeof x === "string") : undefined,
  };
}

function clean(s: GmailSyncState): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(s).filter(([, v]) => v !== undefined && !(Array.isArray(v) && v.length === 0)),
  );
}

export class GmailConnector implements MailConnector {
  readonly provider = "gmail" as const;
  readonly method = "gmail_api" as const;
  private creds: OAuthCredentials;
  private readonly opts: { accountId: number; address: string; onCredentials: CredentialSaver };

  constructor(creds: OAuthCredentials, opts: { accountId: number; address: string; onCredentials: CredentialSaver }) {
    this.creds = creds;
    this.opts = opts;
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

  private async request(path: string, init: { method?: string; query?: Query; body?: unknown } = {}): Promise<Response> {
    const url = new URL(`${API}/${path}`);
    for (const [k, v] of Object.entries(init.query ?? {})) {
      if (v === undefined) continue;
      for (const x of Array.isArray(v) ? v : [v]) url.searchParams.append(k, String(x));
    }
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
      if (!res.ok) throw await this.httpError(res);
      return res;
    }
    throw new MailConnectError("Gmail rejected the access token", RECONNECT_HINT.google, "auth");
  }

  private async json<T>(path: string, init: { method?: string; query?: Query; body?: unknown } = {}): Promise<T> {
    const res = await this.request(path, init);
    const text = await res.text();
    return (text ? JSON.parse(text) : {}) as T;
  }

  private async httpError(res: Response): Promise<ProviderHttpError> {
    const msg = await errorMessage(res);
    const message = `Gmail API ${res.status}: ${msg}`;
    if (res.status === 429 || /rate ?limit/i.test(msg)) {
      return new ProviderHttpError(message, "Gmail is rate limiting this account; sync resumes shortly", "quota", res.status);
    }
    if (res.status === 401 || res.status === 403) {
      return new ProviderHttpError(message, RECONNECT_HINT.google, "auth", res.status);
    }
    if (res.status >= 500) {
      return new ProviderHttpError(message, "Gmail is temporarily unavailable; try again later", "network", res.status);
    }
    return new ProviderHttpError(message, "The Gmail API rejected the request", "unknown", res.status);
  }

  private static is404(e: unknown): boolean {
    return e instanceof ProviderHttpError && e.status === 404;
  }

  // ------------------------------------------------------------- account

  async verify(): Promise<{ address: string; aliases?: string[] }> {
    const profile = await this.json<{ emailAddress?: string }>("profile");
    if (!profile.emailAddress) throw new MailConnectError("Gmail returned no address", RECONNECT_HINT.google, "auth");
    const address = profile.emailAddress.toLowerCase();
    let aliases: string[] = [];
    try {
      const sendAs = await this.json<{ sendAs?: { sendAsEmail?: string }[] }>("settings/sendAs");
      aliases = (sendAs.sendAs ?? [])
        .map((s) => s.sendAsEmail?.toLowerCase())
        .filter((a): a is string => !!a && a !== address);
    } catch {
      // aliases are optional
    }
    return { address, aliases };
  }

  async listFolders(): Promise<{ path: string; folder: MailFolder; name: string }[]> {
    const res = await this.json<{ labels?: { id: string; name: string; type?: string }[] }>("labels");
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
      const m = await this.json<GmailMessage>(`messages/${encodeURIComponent(id)}`, { query: { format: "raw" } });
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
      const m = await this.json<GmailMessage>(`messages/${encodeURIComponent(id)}`, { query: { format: "minimal" } });
      return m.labelIds ?? [];
    } catch (e) {
      if (GmailConnector.is404(e)) return null;
      throw e;
    }
  }

  async pullChanges(stateIn: Record<string, unknown>, opts: PullOptions): Promise<PullResult> {
    const state = readState(stateIn);
    return state.historyId ? this.incremental(state, opts) : this.fullSync(state, opts);
  }

  private async fullSync(state: GmailSyncState, opts: PullOptions): Promise<PullResult> {
    const pendingHistoryId =
      state.pendingHistoryId ?? (await this.json<{ historyId?: string }>("profile")).historyId ?? undefined;
    const q = `after:${Math.floor(opts.since.getTime() / 1000)}`;
    const max = Math.max(1, opts.maxMessages);
    let pageToken = state.pageToken;
    const added: RemoteMessage[] = [];
    let fetched = 0;
    do {
      const page = await this.json<{ messages?: { id: string }[]; nextPageToken?: string }>("messages", {
        query: { q, maxResults: Math.min(500, max - fetched), pageToken },
      });
      const ids = (page.messages ?? []).map((m) => m.id);
      fetched += ids.length;
      const msgs = await mapLimit(ids, CONCURRENCY, (id) => this.getRaw(id));
      for (const m of msgs) if (m) added.push(m);
      pageToken = page.nextPageToken;
    } while (pageToken && fetched < max);

    if (pageToken) {
      return { added, changed: [], removed: [], state: clean({ pendingHistoryId, pageToken }), more: true };
    }
    return { added, changed: [], removed: [], state: clean({ historyId: pendingHistoryId }), more: false };
  }

  private async incremental(state: GmailSyncState, opts: PullOptions): Promise<PullResult> {
    // Latest event per message id, in history order.
    const status = new Map<string, "added" | "deleted" | "changed">();
    for (const id of state.pendingAdds ?? []) status.set(id, "added");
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
      throw e;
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
    const now = addIds.slice(0, max);
    const later = addIds.slice(max);
    const added: RemoteMessage[] = [];
    for (const m of await mapLimit(now, CONCURRENCY, (id) => this.getRaw(id))) if (m) added.push(m);

    const changed: RemoteChange[] = [];
    const labelSets = await mapLimit(changeIds, CONCURRENCY, (id) => this.getLabels(id));
    changeIds.forEach((id, i) => {
      const labels = labelSets[i];
      if (!labels) {
        removed.push(id);
        return;
      }
      const f = flagsFromLabels(labels);
      changed.push({ remoteId: id, seen: f.seen, flagged: f.flagged, folder: folderFromLabels(labels), labels });
    });

    return {
      added,
      changed,
      removed,
      state: clean({ historyId, pendingAdds: later }),
      more: later.length > 0,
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
        await this.request(`messages/${encodeURIComponent(id)}/trash`, { method: "POST" });
      } catch (e) {
        if (!GmailConnector.is404(e)) throw e;
      }
    });
  }

  async send(raw: Buffer, meta: SendMeta): Promise<{ remoteId?: string | null }> {
    const body: { raw: string; threadId?: string } = { raw: raw.toString("base64url") };
    if (meta.providerThreadId) body.threadId = meta.providerThreadId;
    const res = await this.json<{ id?: string }>("messages/send", { method: "POST", body });
    return { remoteId: res.id ?? null };
  }

  async saveDraft(raw: Buffer, previousDraftId?: string | null): Promise<{ draftId: string }> {
    const body = { message: { raw: raw.toString("base64url") } };
    if (previousDraftId) {
      try {
        const res = await this.json<{ id: string }>(`drafts/${encodeURIComponent(previousDraftId)}`, {
          method: "PUT",
          body,
        });
        return { draftId: res.id };
      } catch (e) {
        if (!GmailConnector.is404(e)) throw e; // draft gone: create a new one
      }
    }
    const res = await this.json<{ id: string }>("drafts", { method: "POST", body });
    return { draftId: res.id };
  }

  async deleteDraft(draftId: string): Promise<void> {
    try {
      await this.request(`drafts/${encodeURIComponent(draftId)}`, { method: "DELETE" });
    } catch (e) {
      if (!GmailConnector.is404(e)) throw e;
    }
  }
}
