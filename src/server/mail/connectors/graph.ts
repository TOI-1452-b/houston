// Microsoft Graph v1.0 connector (VITA-127) for Outlook.com and Microsoft 365.
// All calls send `Prefer: IdType="ImmutableId"` so message ids survive moves.
// Sync: one delta query per well-known folder; cursor (nextLink/deltaLink) per folder.
import { randomBytes } from "node:crypto";
import type { MailFolder } from "@/db/schema/mail";
import { getSetting, setSetting } from "@/lib/settings";
import {
  ProviderHttpError,
  RECONNECT_HINT,
  chunk,
  errorMessage,
  fetchWithRetry,
  isRateLimited,
  readApiError,
  type ApiErrorInfo,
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
  type RemoteMessage,
  type SendMeta,
} from "./types";

export const GRAPH = "https://graph.microsoft.com/v1.0";

export const GRAPH_THROTTLE_HINT = "Paused by Outlook for a minute (throttling); sync continues on its own";

/**
 * Maps a Graph error. Throttling is 429 (or 503 with Retry-After) and carries Retry-After
 * (learn.microsoft.com/graph/throttling): the engine waits that long before the next sync.
 */
export function classifyGraphError(info: ApiErrorInfo): ProviderHttpError {
  const message = `Microsoft Graph ${info.status}: ${info.message}`;
  if (isRateLimited(info) || (info.status === 503 && info.retryAfterMs !== null)) {
    const e = new ProviderHttpError(message, GRAPH_THROTTLE_HINT, "quota", info.status);
    e.retryAfterMs = info.retryAfterMs;
    return e;
  }
  if (info.status === 401 || info.status === 403) {
    return new ProviderHttpError(message, RECONNECT_HINT.microsoft, "auth", info.status);
  }
  if (info.status >= 500) {
    return new ProviderHttpError(message, "Outlook is temporarily unavailable; sync retries on its own", "network", info.status);
  }
  return new ProviderHttpError(message, "Microsoft Graph rejected the request", "unknown", info.status);
}
const PREFER_ID = 'IdType="ImmutableId"';
const SKEW_MS = 60_000;
const CONCURRENCY = 6;
/** Items created this long before the previous round are still treated as new (clock skew). */
const NEW_ITEM_SLACK_MS = 5 * 60_000;

/** Graph well-known folder name → our folder. */
export const WELL_KNOWN: Record<string, MailFolder> = {
  inbox: "inbox",
  sentitems: "sent",
  drafts: "drafts",
  archive: "archive",
  junkemail: "spam",
  deleteditems: "trash",
};
const FOLDER_TO_WELL_KNOWN: Partial<Record<MailFolder, string>> = Object.fromEntries(
  Object.entries(WELL_KNOWN).map(([wk, f]) => [f, wk]),
);

const DELTA_SELECT = "id,isRead,flag,conversationId,parentFolderId,receivedDateTime,createdDateTime";

type DeltaItem = {
  id: string;
  isRead?: boolean;
  flag?: { flagStatus?: string };
  conversationId?: string;
  createdDateTime?: string;
  receivedDateTime?: string;
  "@removed"?: { reason?: string };
};
type DeltaPage = { value?: DeltaItem[]; "@odata.nextLink"?: string; "@odata.deltaLink"?: string };

/** Per-folder cursor stored in sync_state.folders[<wellKnown>]. */
export type GraphFolderState = {
  /** nextLink (round in progress) or deltaLink (round complete). */
  link?: string;
  /** The current round is the first one (everything is `added`). */
  initial?: boolean;
  /** When the current round started (epoch ms). */
  roundAt?: number;
  /** When the last completed round started: older items are flag/folder changes. */
  prevSyncAt?: number;
};
export type GraphSyncState = { folders: Record<string, GraphFolderState> };

type Opts = { accountId: number; address: string; onCredentials: CredentialSaver };
type RequestInit2 = { method?: string; body?: unknown; text?: string; prefer?: string };

function readState(s: Record<string, unknown>): GraphSyncState {
  const folders: Record<string, GraphFolderState> = {};
  const raw = s.folders;
  if (raw && typeof raw === "object") {
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (!WELL_KNOWN[k] || !v || typeof v !== "object") continue;
      const o = v as Record<string, unknown>;
      folders[k] = {
        link: typeof o.link === "string" ? o.link : undefined,
        initial: o.initial === true,
        roundAt: typeof o.roundAt === "number" ? o.roundAt : undefined,
        prevSyncAt: typeof o.prevSyncAt === "number" ? o.prevSyncAt : undefined,
      };
    }
  }
  return { folders };
}

function stripUndefined<T extends object>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
}

export class GraphConnector implements MailConnector {
  readonly provider = "microsoft" as const;
  readonly method = "graph" as const;
  private creds: OAuthCredentials;
  private readonly opts: Opts;

  constructor(creds: OAuthCredentials, opts: Opts) {
    this.creds = creds;
    this.opts = opts;
  }

  capabilities(): ConnectorCapabilities {
    return { idle: false, savesSentCopy: true, threadIds: true, incremental: true };
  }

  // ------------------------------------------------------------------ HTTP

  /** Current access token (refreshes when it expires within 60 s). */
  async accessToken(force = false): Promise<string> {
    if (force || this.creds.expiresAt - SKEW_MS <= Date.now()) {
      this.creds = await refreshToken("microsoft", this.creds.refreshToken);
      await this.opts.onCredentials(this.creds);
    }
    return this.creds.accessToken;
  }

  private async request(pathOrUrl: string, init: RequestInit2 = {}): Promise<Response> {
    const url = pathOrUrl.startsWith("https://") ? pathOrUrl : `${GRAPH}${pathOrUrl}`;
    // Never send the token anywhere but Graph (links come from stored sync state).
    if (!url.startsWith(`${GRAPH}/`)) {
      throw new MailConnectError("Refusing a non-Graph URL", "Reset the account's sync state", "unknown");
    }
    for (let attempt = 0; attempt < 2; attempt++) {
      const token = await this.accessToken(attempt === 1);
      const headers: Record<string, string> = {
        Authorization: `Bearer ${token}`,
        Prefer: init.prefer ? `${PREFER_ID}, ${init.prefer}` : PREFER_ID,
      };
      let body: string | undefined;
      if (init.text !== undefined) {
        headers["Content-Type"] = "text/plain";
        body = init.text;
      } else if (init.body !== undefined) {
        headers["Content-Type"] = "application/json";
        body = JSON.stringify(init.body);
      }
      const res = await fetchWithRetry(url, { method: init.method ?? "GET", headers, body });
      if (res.status === 401 && attempt === 0) continue;
      if (!res.ok) throw await this.httpError(res);
      return res;
    }
    throw new MailConnectError("Microsoft rejected the access token", RECONNECT_HINT.microsoft, "auth");
  }

  private async json<T>(pathOrUrl: string, init: RequestInit2 = {}): Promise<T> {
    const res = await this.request(pathOrUrl, init);
    const text = await res.text();
    return (text ? JSON.parse(text) : {}) as T;
  }

  private async httpError(res: Response): Promise<ProviderHttpError> {
    return classifyGraphError(await readApiError(res));
  }

  private static is404(e: unknown): boolean {
    return e instanceof ProviderHttpError && e.status === 404;
  }

  // ------------------------------------------------------------- account

  async verify(): Promise<{ address: string; aliases?: string[] }> {
    const me = await this.json<{ mail?: string | null; userPrincipalName?: string | null }>(
      "/me?$select=mail,userPrincipalName",
    );
    const address = (me.mail || me.userPrincipalName || "").toLowerCase();
    if (!address) throw new MailConnectError("Microsoft returned no address", RECONNECT_HINT.microsoft, "auth");
    return { address };
  }

  async listFolders(): Promise<{ path: string; folder: MailFolder; name: string }[]> {
    const rows = await mapLimit(Object.entries(WELL_KNOWN), CONCURRENCY, async ([wk, folder]) => {
      try {
        const f = await this.json<{ displayName?: string }>(`/me/mailFolders/${wk}?$select=displayName`);
        return { path: wk, folder, name: f.displayName || wk };
      } catch (e) {
        if (GraphConnector.is404(e)) return null; // e.g. no Archive folder yet
        throw e;
      }
    });
    return rows.filter((r): r is { path: string; folder: MailFolder; name: string } => r !== null);
  }

  // ---------------------------------------------------------------- sync

  private async getMime(id: string): Promise<Buffer | null> {
    try {
      const res = await this.request(`/me/messages/${encodeURIComponent(id)}/$value`);
      return Buffer.from(await res.arrayBuffer());
    } catch (e) {
      if (GraphConnector.is404(e)) return null;
      throw e;
    }
  }

  private initialDeltaUrl(wk: string, since: Date): string {
    const q = new URLSearchParams({
      $select: DELTA_SELECT,
      $filter: `receivedDateTime ge ${since.toISOString()}`,
    });
    return `${GRAPH}/me/mailFolders/${wk}/messages/delta?${q}`;
  }

  async pullChanges(stateIn: Record<string, unknown>, opts: PullOptions): Promise<PullResult> {
    const state = readState(stateIn);
    const max = Math.max(1, opts.maxMessages);
    const now = Date.now();

    /** id → [folder, item] of items to download. */
    const toAdd = new Map<string, { folder: MailFolder; wk: string; item: DeltaItem }>();
    const changed = new Map<string, RemoteChange>();
    const removedCandidates = new Set<string>();
    let more = false;

    for (const wk of Object.keys(WELL_KNOWN)) {
      const folder = WELL_KNOWN[wk];
      const prev = state.folders[wk] ?? {};
      if (toAdd.size >= max) {
        more = true; // budget spent: this folder waits for the next cycle
        continue;
      }
      const startingFresh = !prev.link;
      const fs: GraphFolderState = {
        link: prev.link ?? this.initialDeltaUrl(wk, opts.since),
        initial: startingFresh ? true : prev.initial,
        roundAt: prev.roundAt ?? now,
        prevSyncAt: prev.prevSyncAt,
      };

      let url: string | undefined = fs.link;
      try {
        while (url) {
          const page: DeltaPage = await this.json<DeltaPage>(url, { prefer: "odata.maxpagesize=50" });
          for (const item of page.value ?? []) {
            if (item["@removed"]) {
              removedCandidates.add(item.id);
              continue;
            }
            const created = Date.parse(item.createdDateTime ?? item.receivedDateTime ?? "");
            const isNew =
              fs.initial ||
              fs.prevSyncAt === undefined ||
              Number.isNaN(created) ||
              created >= fs.prevSyncAt - NEW_ITEM_SLACK_MS;
            if (isNew) {
              changed.delete(item.id);
              toAdd.set(item.id, { folder, wk, item });
            } else if (!toAdd.has(item.id)) {
              changed.set(item.id, {
                remoteId: item.id,
                seen: item.isRead ?? false,
                flagged: item.flag?.flagStatus === "flagged",
                folder,
                labels: [wk],
              });
            }
          }
          if (page["@odata.deltaLink"]) {
            // Round complete.
            fs.link = page["@odata.deltaLink"];
            fs.prevSyncAt = fs.roundAt;
            fs.roundAt = undefined;
            fs.initial = false;
            url = undefined;
          } else if (page["@odata.nextLink"]) {
            fs.link = page["@odata.nextLink"];
            url = fs.link;
            if (toAdd.size >= max) {
              more = true;
              url = undefined;
            }
          } else {
            url = undefined;
          }
        }
      } catch (e) {
        // Delta token expired / folder missing (e.g. no Archive): restart that folder.
        if (e instanceof ProviderHttpError && (e.status === 404 || e.status === 410)) {
          if (e.status === 410) {
            state.folders[wk] = {};
            more = true;
          } else {
            state.folders[wk] = prev;
          }
          continue;
        }
        throw e;
      }
      state.folders[wk] = stripUndefined(fs);
    }

    // Download MIME for new items.
    const entries = [...toAdd.entries()];
    const mimes = await mapLimit(entries, CONCURRENCY, ([id]) => this.getMime(id));
    const added: RemoteMessage[] = [];
    entries.forEach(([id, { folder, wk, item }], i) => {
      const raw = mimes[i];
      if (!raw) return;
      added.push({
        remoteId: id,
        folder,
        labels: [wk],
        providerThreadId: item.conversationId ?? null,
        flags: { seen: item.isRead ?? false, flagged: item.flag?.flagStatus === "flagged", answered: false },
        raw,
      });
    });

    // Removed from one folder but present in another (a move): it's a change, not a removal.
    const removed = [...removedCandidates].filter((id) => !toAdd.has(id) && !changed.has(id));

    return {
      added,
      changed: [...changed.values()],
      removed,
      state: { folders: state.folders },
      more,
    };
  }

  async fetchRaw(remoteId: string): Promise<Buffer> {
    const raw = await this.getMime(remoteId);
    if (!raw) throw new MailConnectError("Message not found in Outlook", "It was deleted in Outlook", "unknown");
    return raw;
  }

  // ------------------------------------------------------------- actions

  async setFlags(remoteIds: string[], flags: { seen?: boolean; flagged?: boolean }): Promise<void> {
    const patch: { isRead?: boolean; flag?: { flagStatus: string } } = {};
    if (flags.seen !== undefined) patch.isRead = flags.seen;
    if (flags.flagged !== undefined) patch.flag = { flagStatus: flags.flagged ? "flagged" : "notFlagged" };
    if (!remoteIds.length || !Object.keys(patch).length) return;
    if (remoteIds.length === 1) {
      await this.request(`/me/messages/${encodeURIComponent(remoteIds[0])}`, { method: "PATCH", body: patch });
      return;
    }
    for (const part of chunk(remoteIds, 20)) {
      const res = await this.json<{ responses?: { id: string; status: number; body?: unknown }[] }>("/$batch", {
        method: "POST",
        body: {
          requests: part.map((id, i) => ({
            id: String(i),
            method: "PATCH",
            url: `/me/messages/${encodeURIComponent(id)}`,
            headers: { "Content-Type": "application/json", Prefer: PREFER_ID },
            body: patch,
          })),
        },
      });
      const failed = (res.responses ?? []).filter((r) => r.status >= 400 && r.status !== 404);
      if (failed.length) {
        const status = failed[0].status;
        throw new ProviderHttpError(
          `Microsoft Graph batch: ${failed.length} of ${part.length} updates failed (${status})`,
          status === 401 || status === 403 ? RECONNECT_HINT.microsoft : "Try again later",
          status === 401 || status === 403 ? "auth" : status === 429 ? "quota" : "unknown",
          status,
        );
      }
    }
  }

  async move(remoteIds: string[], to: MailFolder): Promise<Record<string, string>> {
    const destinationId = FOLDER_TO_WELL_KNOWN[to];
    if (!destinationId) {
      throw new MailConnectError(`Cannot move messages to ${to} in Outlook`, "Pick a standard folder", "unknown");
    }
    const map: Record<string, string> = {};
    await mapLimit(remoteIds, CONCURRENCY, async (id) => {
      const res = await this.json<{ id?: string }>(`/me/messages/${encodeURIComponent(id)}/move`, {
        method: "POST",
        body: { destinationId },
      });
      if (res.id) map[id] = res.id;
    });
    return map;
  }

  async trash(remoteIds: string[]): Promise<void> {
    await this.move(remoteIds, "trash");
  }

  /** Graph threads by the MIME headers; recipients come from To/Cc/Bcc in the MIME (keep Bcc!). */
  async send(raw: Buffer, meta?: SendMeta): Promise<{ remoteId?: string | null }> {
    void meta;
    await this.request("/me/sendMail", { method: "POST", text: raw.toString("base64") });
    return { remoteId: null };
  }

  async saveDraft(raw: Buffer, previousDraftId?: string | null): Promise<{ draftId: string }> {
    const res = await this.json<{ id: string }>("/me/messages", { method: "POST", text: raw.toString("base64") });
    if (previousDraftId) await this.deleteDraft(previousDraftId);
    return { draftId: res.id };
  }

  async deleteDraft(draftId: string): Promise<void> {
    try {
      await this.request(`/me/messages/${encodeURIComponent(draftId)}`, { method: "DELETE" });
    } catch (e) {
      if (!GraphConnector.is404(e)) throw e;
    }
  }
}

// ------------------------------------------------------------- change notifications

const CLIENT_STATE_KEY = "mail.graph.clientState";

/** Shared secret Graph echoes in every notification (created on first use). */
export async function graphClientState(create = true): Promise<string | null> {
  const cur = await getSetting<unknown>(CLIENT_STATE_KEY, null);
  if (typeof cur === "string" && cur) return cur;
  if (!create) return null;
  const next = randomBytes(32).toString("base64url");
  await setSetting(CLIENT_STATE_KEY, next);
  return next;
}

/**
 * Subscribes to new/updated inbox messages (near-live sync). Only useful when APP_URL is
 * public https: Graph validates `notificationUrl` by POSTing a validationToken to it.
 */
export async function createGraphSubscription(
  accessToken: string,
  notificationUrl: string,
): Promise<{ id: string; expirationDateTime: string }> {
  const clientState = await graphClientState(true);
  const res = await fetchWithRetry(`${GRAPH}/subscriptions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      changeType: "created,updated",
      notificationUrl,
      resource: "me/mailFolders('inbox')/messages",
      expirationDateTime: new Date(Date.now() + 2 * 24 * 3600_000).toISOString(),
      clientState,
    }),
  });
  if (!res.ok) {
    const msg = await errorMessage(res);
    throw new ProviderHttpError(
      `Microsoft Graph subscription failed (${res.status}): ${msg}`,
      res.status === 401 || res.status === 403
        ? RECONNECT_HINT.microsoft
        : "The notification URL must be public https and answer the validation request",
      res.status === 401 || res.status === 403 ? "auth" : "unknown",
      res.status,
    );
  }
  return (await res.json()) as { id: string; expirationDateTime: string };
}
