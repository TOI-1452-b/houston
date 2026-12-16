"use client";
import { useState } from "react";
import {
  connectImapAccount,
  removeAccountAction,
  syncNow,
  updateAccountAction,
} from "@/app/(app)/mail/actions";
import { cn } from "@/lib/cn";
import { SoftButton } from "../bits";
import { since } from "../format";
import { pauseText, syncLine } from "../sync-status";
import { useNow } from "@/components/ui/now";
import type { SyncProgress } from "@/server/mail/sync-progress";
import { Check, fld, InfoTip, Inner, Modal, SettingsCard } from "./controls";
import { ContinueButton } from "@/components/connections/ContinueButton";
import { useSettingsHref } from "@/components/settings/SettingsLink";
import { IcloudModal, ProtonModal } from "@/components/connections/GuidedModals";

export type AccountRow = {
  id: number;
  provider: string;
  method: string;
  methodLabel: string;
  providerName: string;
  label: string;
  address: string;
  aliases: string[];
  color: string;
  signature: string | null;
  isWork: boolean;
  isSample: boolean;
  status: string;
  lastSyncAt: string | null;
  lastError: string | null;
  progress: SyncProgress | null;
};

export type OAuthStatus = {
  google: { configured: boolean; clientId: string | null };
  microsoft: { configured: boolean; clientId: string | null; tenant: string };
};

const STATUS: Record<string, { text: string; cls: string }> = {
  ok: { text: "Synced", cls: "bg-ok-soft border-ok/40 text-ok" },
  syncing: { text: "Syncing", cls: "bg-blue-soft border-blue/40 text-blue" },
  error: { text: "Error", cls: "bg-bad-soft border-bad/40 text-bad" },
  needs_auth: { text: "Reconnect", cls: "bg-accent-soft border-accent/45 text-accent-text" },
  paused: { text: "Paused", cls: "bg-inner border-line text-muted" },
};

export function MailboxesSection({
  accounts,
  oauth,
  notice,
}: {
  accounts: AccountRow[];
  oauth: OAuthStatus;
  notice: { error?: string; connected?: boolean };
}) {
  const [connect, setConnect] = useState(false);
  return (
    <SettingsCard id="mailboxes" label="Mailboxes">
      <div className="flex items-center justify-between gap-3">
        <span className="tile-title">Mailboxes</span>
        <SoftButton onClick={() => setConnect(true)}>+ Connect mailbox</SoftButton>
      </div>
      {notice.error && (
        <p className="bg-bad-soft border-bad/40 text-bad rounded-inner m-0 border px-3 py-2 text-[13px]">{notice.error}</p>
      )}
      {notice.connected && (
        <p className="bg-ok-soft border-ok/40 text-ok rounded-inner m-0 border px-3 py-2 text-[13px]">
          Mailbox connected. The first sync runs in the background.
        </p>
      )}
      {accounts.some((a) => a.isSample) && (
        <p className="text-faint m-0 text-[12px]">Sample data: these mailboxes are examples and do not sync.</p>
      )}
      {accounts.length === 0 && (
        <p className="text-muted m-0 text-sm">
          No mailbox yet. Connect Gmail, Outlook, iCloud or Proton to get started.
        </p>
      )}
      {accounts.map((a) => (
        <AccountItem key={a.id} a={a} />
      ))}
      {connect && <ConnectDialog oauth={oauth} onClose={() => setConnect(false)} />}
    </SettingsCard>
  );
}

function AccountItem({ a }: { a: AccountRow }) {
  const [open, setOpen] = useState<"signature" | "edit" | null>(null);
  const [sig, setSig] = useState(a.signature ?? "");
  const [label, setLabel] = useState(a.label);
  const [aliases, setAliases] = useState(a.aliases.join(", "));
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Relative times only after hydration (the server's minute can differ from the browser's).
  const now = useNow();
  const line = syncLine(a.progress, a.provider, now ?? undefined);
  const paused = !!a.progress?.pausedUntil;
  const st = paused
    ? { text: "Paused", cls: STATUS.syncing.cls }
    : a.progress?.importing && a.status !== "error" && a.status !== "needs_auth"
      ? { text: "Importing", cls: STATUS.syncing.cls }
      : (STATUS[a.status] ?? STATUS.ok);

  const save = async (patch: Parameters<typeof updateAccountAction>[1]) => {
    setBusy(true);
    const r = await updateAccountAction(a.id, patch);
    setBusy(false);
    setMsg(r.ok ? "Saved" : r.error);
    if (r.ok) setOpen(null);
  };

  return (
    <Inner className="gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <span className="bg-chip border-border text-text-soft rounded-inner relative grid h-7 w-7 shrink-0 place-items-center border text-[12px] font-medium">
          {a.providerName[0]}
          <span className="outline-inner absolute -right-px -bottom-px h-2 w-2 rounded-xs outline-2" style={{ background: a.color }} aria-hidden="true" />
        </span>
        <span className="flex min-w-[200px] flex-[1_1_200px] flex-col">
          <span className="truncate">
            {a.address}
            {a.isWork && <span className="bg-chip border-border text-text-soft rounded-chip ml-2 border px-1.5 py-px text-[11px] font-medium">Work</span>}
          </span>
          <span className="text-muted truncate text-[12px]" title={`${a.label}, ${a.methodLabel}`}>
            {a.methodLabel.replaceAll(" · ", ", ")}
            {a.lastSyncAt && now ? `, synced ${since(a.lastSyncAt, new Date(now))} ago` : ""}
          </span>
        </span>
        <span className={cn("rounded-chip border px-1.5 py-px text-[11px] font-medium", st.cls)} title={a.lastError ?? undefined}>
          {st.text}
        </span>
        <SoftButton
          className="h-8 px-3"
          onClick={() => setOpen(open === "signature" ? null : "signature")}
          aria-expanded={open === "signature"}
        >
          Signature
        </SoftButton>
        <SoftButton
          className="h-8 px-3"
          onClick={() => setOpen(open === "edit" ? null : "edit")}
          aria-expanded={open === "edit"}
        >
          Edit
        </SoftButton>
      </div>
      {a.lastError && (a.status === "error" || a.status === "needs_auth") && (
        <p className="text-bad m-0 text-[13px]">{a.lastError}</p>
      )}
      {line && !(a.lastError && (a.status === "error" || a.status === "needs_auth")) && (
        <p className="text-muted m-0 text-[13px]" role="status" suppressHydrationWarning>
          {line}
          {paused ? ". The import continues on its own." : a.progress?.importing ? ". Newest mail first; it continues in the background." : ""}
        </p>
      )}
      {open === "signature" && (
        <div className="flex flex-col gap-2">
          <textarea
            rows={4}
            value={sig}
            onChange={(e) => setSig(e.target.value)}
            aria-label={`Signature for ${a.address}`}
            placeholder="Best,\nYour name"
            className={cn(fld, "resize-y leading-relaxed")}
          />
          <div className="flex gap-2">
            <SoftButton primary disabled={busy} onClick={() => void save({ signature: sig.trim() || null })}>
              Save signature
            </SoftButton>
            <span className="text-muted self-center text-[12px]">Added below new mail and replies from this account.</span>
          </div>
        </div>
      )}
      {open === "edit" && (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap gap-3">
            <label className="flex flex-[1_1_200px] flex-col gap-1">
              <span className="lbl">Label</span>
              <input value={label} onChange={(e) => setLabel(e.target.value)} className={fld} />
            </label>
            <label className="flex flex-[2_1_260px] flex-col gap-1">
              <span className="lbl">Aliases (comma separated)</span>
              <input
                value={aliases}
                onChange={(e) => setAliases(e.target.value)}
                placeholder="me@domain.com"
                className={fld}
              />
            </label>
          </div>
          <Check checked={a.isWork} onChange={(v) => void save({ isWork: v })}>
            Work account (used for the external-domain warning)
          </Check>
          <div className="flex flex-wrap gap-2">
            <SoftButton
              primary
              disabled={busy}
              onClick={() =>
                void save({
                  label: label.trim() || a.label,
                  aliases: aliases
                    .split(",")
                    .map((x) => x.trim())
                    .filter(Boolean),
                })
              }
            >
              Save
            </SoftButton>
            {!a.isSample && (
              <SoftButton
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  const r = await syncNow(a.id);
                  setBusy(false);
                  if (!r.ok) return setMsg(r.error);
                  const d = r.data;
                  if (d && "error" in d) setMsg(d.error);
                  else if (d && "pausedUntil" in d && d.pausedUntil) setMsg(`${pauseText(a.provider, new Date(d.pausedUntil))}. The import continues on its own.`);
                  else if (d && "more" in d && d.more) setMsg("Imported a batch; the rest continues in the background.");
                  else setMsg("Sync finished");
                }}
              >
                Sync now
              </SoftButton>
            )}
            <SoftButton
              className="bg-bad-soft border-bad/40 text-bad hover:bg-bad/15"
              disabled={busy}
              onClick={async () => {
                if (
                  !window.confirm(
                    `Remove ${a.address}? Its mail is deleted from this dashboard (not from the provider).`,
                  )
                )
                  return;
                const r = await removeAccountAction(a.id);
                if (!r.ok) setMsg(r.error);
              }}
            >
              Remove
            </SoftButton>
          </div>
        </div>
      )}
      {msg && (
        <span className="text-muted text-[12px]" role="status">
          {msg}
        </span>
      )}
    </Inner>
  );
}

/* ---------- Connect dialogs ---------- */

type Kind = "google" | "gmail_imap" | "microsoft" | "icloud" | "proton" | "custom";

const OPTIONS: { kind: Kind; title: string; sub: string }[] = [
  { kind: "google", title: "Gmail", sub: "Google API with OAuth (recommended)" },
  { kind: "gmail_imap", title: "Gmail", sub: "IMAP / SMTP with app password" },
  { kind: "microsoft", title: "Outlook / Microsoft 365", sub: "Microsoft Graph with OAuth" },
  { kind: "icloud", title: "iCloud Mail", sub: "IMAP / SMTP with app-specific password" },
  { kind: "proton", title: "Proton Mail", sub: "Proton Mail Bridge container" },
  { kind: "custom", title: "Other mailbox", sub: "Any IMAP / SMTP server" },
];

function ConnectDialog({ oauth, onClose }: { oauth: OAuthStatus; onClose: () => void }) {
  const [kind, setKind] = useState<Kind | null>(null);
  // OAuth comes back to the current page with the settings modal open at Mail › Mailboxes.
  const returnTo = useSettingsHref("mail.mailboxes");
  const opt = OPTIONS.find((o) => o.kind === kind);
  // VITA-153: iCloud and Proton use the guided setup shared with Settings › Connections.
  if (kind === "icloud") return <IcloudModal active={["mail"]} onClose={onClose} onDone={onClose} />;
  if (kind === "proton") return <ProtonModal initial="mail" onClose={onClose} onDone={onClose} />;
  return (
    <Modal title={opt ? `Connect ${opt.title}` : "Connect a mailbox"} onClose={onClose} wide={!!kind}>
      {!kind ? (
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <ContinueButton provider="google" ready={oauth.google.configured} returnTo={returnTo} className="w-full" />
            <ContinueButton
              provider="microsoft"
              ready={oauth.microsoft.configured}
              returnTo={returnTo}
              className="w-full"
            />
            <p className="text-faint m-0 text-[12px]">
              One sign-in covers mail and, when the Calendar widget is on, that account&apos;s calendars.
            </p>
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {OPTIONS.filter((o) => o.kind !== "google" && o.kind !== "microsoft").map((o) => (
              <button
                key={o.kind}
                type="button"
                onClick={() => setKind(o.kind)}
                className="bg-chip border-border hover:bg-chip-hover hover:border-border-strong rounded-inner flex cursor-pointer items-center gap-3 border px-3.5 py-3 text-left transition-colors duration-150"
              >
                <span className="bg-chip border-border text-text-soft rounded-inner grid h-7 w-7 shrink-0 place-items-center border text-[12px] font-medium">
                  {o.title[0]}
                </span>
                <span className="flex flex-col">
                  <span>{o.title}</span>
                  <span className="text-muted text-[12px]">{o.sub}</span>
                </span>
              </button>
            ))}
          </div>
        </div>
      ) : kind === "google" || kind === "microsoft" ? null : (
        <PasswordForm kind={kind} onBack={() => setKind(null)} onDone={onClose} />
      )}
    </Modal>
  );
}

function Steps({ items }: { items: React.ReactNode[] }) {
  return (
    <ol className="m-0 flex list-decimal flex-col gap-1 pl-5">
      {items.map((x, i) => (
        <li key={i}>{x}</li>
      ))}
    </ol>
  );
}

const code = "bg-inner border-line rounded-chip border px-1 font-mono text-[12px]";

function PasswordForm({
  kind,
  onBack,
  onDone,
}: {
  kind: Exclude<Kind, "google" | "microsoft">;
  onBack: () => void;
  onDone: () => void;
}) {
  const [address, setAddress] = useState("");
  const [user, setUser] = useState("");
  const [password, setPassword] = useState("");
  const [work, setWork] = useState(false);
  const [custom, setCustom] = useState({
    imapHost: "",
    imapPort: "993",
    imapSecure: true,
    smtpHost: "",
    smtpPort: "465",
    smtpSecure: true,
  });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const guide: Record<typeof kind, React.ReactNode> = {
    icloud: (
      <Steps
        items={[
          <>
            Sign in at account.apple.com → Sign-In and Security → <b>App-Specific Passwords</b>.
          </>,
          <>Create one named &quot;Command Center&quot; (needs two-factor authentication).</>,
          <>Use your iCloud address (…@icloud.com / @me.com) and that password here, not your Apple ID password.</>,
        ]}
      />
    ),
    gmail_imap: (
      <Steps
        items={[
          <>Turn on 2-Step Verification for your Google account.</>,
          <>myaccount.google.com/apppasswords → create an app password.</>,
          <>Make sure IMAP is enabled in Gmail settings → Forwarding and POP/IMAP.</>,
          <>Paste the 16-character password here (spaces are ignored).</>,
        ]}
      />
    ),
    proton: (
      <Steps
        items={[
          <>
            Needs a paid Proton plan. Start the container:{" "}
            <span className={code}>docker compose --profile proton up -d</span> (Coolify: enable the{" "}
            <span className={code}>proton</span> profile).
          </>,
          <>
            Open the <span className={code}>proton-bridge</span> container terminal and run{" "}
            <span className={code}>bridge-cli</span>.
          </>,
          <>
            Type <span className={code}>login</span>, enter your Proton address, password and 2FA code.
          </>,
          <>
            Type <span className={code}>info</span> and copy the <b>Bridge-generated</b> username and password, then{" "}
            <span className={code}>exit</span>.
          </>,
          <>Paste them here. Bridge is only reachable inside the Docker network; see docs/mail/proton-bridge.md.</>,
        ]}
      />
    ),
    custom: <>Ask your provider for the IMAP and SMTP server names. Port 993 / 465 use TLS; 143 / 587 use STARTTLS.</>,
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    const apiKind = kind === "gmail_imap" ? "gmail" : kind;
    const r = await connectImapAccount({
      kind: apiKind,
      address: address.trim(),
      user: user.trim() || undefined,
      password,
      isWork: work,
      custom:
        kind === "custom"
          ? {
              imapHost: custom.imapHost.trim(),
              imapPort: Number(custom.imapPort),
              imapSecure: custom.imapSecure,
              smtpHost: custom.smtpHost.trim(),
              smtpPort: Number(custom.smtpPort),
              smtpSecure: custom.smtpSecure,
            }
          : undefined,
    });
    setBusy(false);
    if (!r.ok) return setErr(r.error);
    onDone();
  };

  const pwLabel =
    kind === "icloud"
      ? "App-specific password"
      : kind === "gmail_imap"
        ? "App password"
        : kind === "proton"
          ? "Bridge password (from info)"
          : "Password";
  return (
    <form onSubmit={submit} className="flex flex-col gap-3 text-sm">
      <div className="flex items-center gap-2">
        <span className="text-muted">How to get the password</span>
        <InfoTip label="Setup guide">{guide[kind]}</InfoTip>
      </div>
      <label className="flex flex-col gap-1">
        <span className="lbl">Email address</span>
        <input
          type="email"
          required
          value={address}
          onChange={(e) => setAddress(e.target.value)}
          className={fld}
          autoComplete="off"
        />
      </label>
      {(kind === "proton" || kind === "custom") && (
        <label className="flex flex-col gap-1">
          <span className="lbl">Username (if different)</span>
          <input value={user} onChange={(e) => setUser(e.target.value)} className={fld} autoComplete="off" />
        </label>
      )}
      <label className="flex flex-col gap-1">
        <span className="lbl">{pwLabel}</span>
        <input
          type="password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className={fld}
          autoComplete="new-password"
        />
      </label>
      {kind === "custom" && (
        <div className="grid grid-cols-[1fr_90px_auto] items-end gap-2">
          <label className="flex flex-col gap-1">
            <span className="lbl">IMAP server</span>
            <input
              required
              value={custom.imapHost}
              onChange={(e) => setCustom({ ...custom, imapHost: e.target.value })}
              className={fld}
            />
          </label>
          <input
            aria-label="IMAP port"
            value={custom.imapPort}
            onChange={(e) => setCustom({ ...custom, imapPort: e.target.value })}
            className={fld}
          />
          <Check checked={custom.imapSecure} onChange={(v) => setCustom({ ...custom, imapSecure: v })}>
            TLS
          </Check>
          <label className="flex flex-col gap-1">
            <span className="lbl">SMTP server</span>
            <input
              required
              value={custom.smtpHost}
              onChange={(e) => setCustom({ ...custom, smtpHost: e.target.value })}
              className={fld}
            />
          </label>
          <input
            aria-label="SMTP port"
            value={custom.smtpPort}
            onChange={(e) => setCustom({ ...custom, smtpPort: e.target.value })}
            className={fld}
          />
          <Check checked={custom.smtpSecure} onChange={(v) => setCustom({ ...custom, smtpSecure: v })}>
            TLS
          </Check>
        </div>
      )}
      <Check checked={work} onChange={setWork}>
        This is my work account
      </Check>
      <p className="text-faint m-0 text-[12px]">
        The password is stored encrypted and only used to talk to your mail server.
      </p>
      {err && (
        <p className="text-bad m-0 text-[13px]" role="alert">
          {err}
        </p>
      )}
      <div className="flex gap-2">
        <SoftButton onClick={onBack}>Back</SoftButton>
        <SoftButton primary type="submit" disabled={busy}>
          {busy ? "Checking…" : "Connect"}
        </SoftButton>
      </div>
    </form>
  );
}
