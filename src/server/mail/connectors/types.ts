// Connector contract (VITA-127). Every provider implements this; the engine
// (src/server/mail/sync.ts, outbox.ts) is the only caller. Connectors deal in raw
// RFC 822 messages so parsing, sanitizing and threading live in one place.
import type { MailFolder, MailMethod, MailProvider } from "@/db/schema/mail";

export type OAuthCredentials = {
  kind: "oauth";
  accessToken: string;
  refreshToken: string;
  /** epoch ms */
  expiresAt: number;
  scope?: string;
};

export type PasswordCredentials = {
  kind: "password";
  user: string;
  pass: string;
  imapHost: string;
  imapPort: number;
  /** true = implicit TLS (993); false = STARTTLS / plain (Bridge 143). */
  imapSecure: boolean;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  /** Proton Bridge uses a self-signed certificate on the internal network. */
  allowSelfSigned?: boolean;
};

export type MailCredentials = OAuthCredentials | PasswordCredentials;

export type RemoteFlags = { seen: boolean; flagged: boolean; answered: boolean };

export type RemoteMessage = {
  remoteId: string;
  folder: MailFolder;
  /** Raw folder path or Gmail label ids. */
  labels: string[];
  providerThreadId?: string | null;
  flags: RemoteFlags;
  /** Full RFC 822 source. */
  raw: Buffer;
};

export type RemoteChange = {
  remoteId: string;
  seen?: boolean;
  flagged?: boolean;
  answered?: boolean;
  folder?: MailFolder;
  labels?: string[];
};

export type PullResult = {
  added: RemoteMessage[];
  changed: RemoteChange[];
  /** remoteIds that no longer exist (expunged / deleted / moved away). */
  removed: string[];
  /** New connector cursor, stored in mail_accounts.sync_state. */
  state: Record<string, unknown>;
  /** More to fetch: the engine calls pullChanges again in the next cycle. */
  more?: boolean;
  /**
   * The provider rate-limited us part way through. `added`/`changed`/`state` hold what was done
   * before that (the state resumes exactly there); the engine pauses the account and retries later.
   */
  throttled?: { retryAfterMs: number | null; message: string };
};

export type PullOptions = {
  /** First sync window (setting, default 90 days). */
  since: Date;
  /** Upper bound of full messages fetched in one call. */
  maxMessages: number;
};

export type ConnectorCapabilities = {
  /** IMAP IDLE / push notifications available. */
  idle: boolean;
  /** Provider keeps a copy in Sent when sending (Gmail API, Graph, Gmail SMTP, Bridge). */
  savesSentCopy: boolean;
  /** Provider supplies thread ids (Gmail threadId, Graph conversationId). */
  threadIds: boolean;
  /** Incremental sync (history id / delta / CONDSTORE). */
  incremental: boolean;
};

export type SendMeta = {
  from: string;
  /** Envelope recipients (to + cc + bcc). */
  recipients: string[];
  /** Provider thread id to attach to (Gmail threadId). */
  providerThreadId?: string | null;
};

export interface MailConnector {
  readonly provider: MailProvider;
  readonly method: MailMethod;
  capabilities(): ConnectorCapabilities;
  /** Checks credentials. Throws MailConnectError with a provider-specific hint. */
  verify(): Promise<{ address: string; aliases?: string[] }>;
  listFolders(): Promise<{ path: string; folder: MailFolder; name: string }[]>;
  pullChanges(state: Record<string, unknown>, opts: PullOptions): Promise<PullResult>;
  /** Raw source of one message (attachments on demand, "older mail on demand"). */
  fetchRaw(remoteId: string): Promise<Buffer>;
  setFlags(remoteIds: string[], flags: { seen?: boolean; flagged?: boolean }): Promise<void>;
  /** Move to a folder (archive = remove from inbox). Returns new remote ids if they change (IMAP). */
  move(remoteIds: string[], to: MailFolder): Promise<Record<string, string> | void>;
  /** Move to trash. */
  trash(remoteIds: string[]): Promise<void>;
  send(raw: Buffer, meta: SendMeta): Promise<{ remoteId?: string | null }>;
  /** Create or replace a draft in the provider's Drafts. */
  saveDraft(raw: Buffer, previousDraftId?: string | null): Promise<{ draftId: string }>;
  deleteDraft(draftId: string): Promise<void>;
  /** Near-live updates (IMAP IDLE). Returns a stop function. */
  watch?(onChange: () => void): Promise<() => Promise<void>>;
  close?(): Promise<void>;
}

/** Called by OAuth connectors when they refresh tokens so the engine can persist them. */
export type CredentialSaver = (creds: MailCredentials) => Promise<void>;

/** Error with a provider-specific, user-facing hint ("Use an app-specific password"). */
export class MailConnectError extends Error {
  constructor(
    message: string,
    public hint: string,
    /**
     * auth: credentials revoked / missing permissions (user must reconnect).
     * setup: provider-side configuration (e.g. Gmail API not enabled), reconnecting does not help.
     * quota: rate limited / throttled, retry later on its own.
     */
    public code: "auth" | "setup" | "network" | "bridge" | "quota" | "unknown" = "unknown",
  ) {
    super(message);
    this.name = "MailConnectError";
  }
  /** quota: how long the provider asked us to wait (Retry-After), if it said. */
  retryAfterMs?: number | null;
}
