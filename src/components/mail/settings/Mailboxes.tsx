"use client";
import { useState } from "react";
import {
  connectImapAccount,
  removeAccountAction,
  saveOAuthClient,
  syncNow,
  updateAccountAction,
} from "@/app/(app)/mail/actions";
import { cn } from "@/lib/cn";
import { SoftButton } from "../bits";
import { since } from "../format";
import { Check, fld, InfoTip, Inner, Modal, SettingsCard } from "./controls";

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
};

export type OAuthStatus = {
  google: { configured: boolean; clientId: string | null; redirectUri: string };
  microsoft: { configured: boolean; clientId: string | null; tenant: string; redirectUri: string };
};

const STATUS: Record<string, { text: string; cls: string }> = {
  ok: { text: "Synced", cls: "bg-[rgba(141,184,169,.14)] text-ok" },
  syncing: { text: "Syncing", cls: "bg-line text-[#C9C6BE]" },
  error: { text: "Error", cls: "bg-[rgba(240,138,110,.14)] text-accent" },
  needs_auth: { text: "Reconnect", cls: "bg-[rgba(240,138,110,.14)] text-accent" },
  paused: { text: "Paused", cls: "bg-line text-muted" },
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
        <span className="lbl text-text">Mailboxes</span>
        <SoftButton onClick={() => setConnect(true)}>+ Connect mailbox</SoftButton>
      </div>
      {notice.error && (
        <p className="text-accent m-0 rounded-xl bg-[rgba(240,138,110,.1)] px-3.5 py-2.5 text-[13px]">{notice.error}</p>
      )}
      {notice.connected && (
        <p className="text-ok m-0 rounded-xl bg-[rgba(141,184,169,.1)] px-3.5 py-2.5 text-[13px]">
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
  const st = STATUS[a.status] ?? STATUS.ok;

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
        <span
          className="text-ground grid h-7 w-7 shrink-0 place-items-center rounded-lg text-xs font-medium"
          style={{ background: a.color }}
        >
          {a.providerName[0]}
        </span>
        <span className="flex min-w-[200px] flex-[1_1_200px] flex-col">
          <span className="truncate">
            {a.address}
            {a.isWork && <span className="bg-line ml-2 rounded-full px-2 py-px text-[11px] text-[#C9C6BE]">Work</span>}
          </span>
          <span className="text-muted truncate text-[12px]" title={`${a.label}, ${a.methodLabel}`}>
            {a.methodLabel.replaceAll(" · ", ", ")}
            {a.lastSyncAt ? ` · synced ${since(a.lastSyncAt)} ago` : ""}
          </span>
        </span>
        <span className={cn("rounded-full px-2 py-0.5 text-[11px]", st.cls)} title={a.lastError ?? undefined}>
          {st.text}
        </span>
        <SoftButton
          className="px-3 py-1.5"
          onClick={() => setOpen(open === "signature" ? null : "signature")}
          aria-expanded={open === "signature"}
        >
          Signature
        </SoftButton>
        <SoftButton
          className="px-3 py-1.5"
          onClick={() => setOpen(open === "edit" ? null : "edit")}
          aria-expanded={open === "edit"}
        >
          Edit
        </SoftButton>
      </div>
      {a.lastError && (a.status === "error" || a.status === "needs_auth") && (
        <p className="text-accent m-0 text-[13px]">{a.lastError}</p>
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
            <span className="text-muted self-center text-xs">Added below new mail and replies from this account.</span>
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
                  setMsg(r.ok ? "Sync finished" : r.error);
                }}
              >
                Sync now
              </SoftButton>
            )}
            <SoftButton
              className="text-accent"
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

const OPTIONS: { kind: Kind; title: string; sub: string; color: string }[] = [
  { kind: "google", title: "Gmail", sub: "Google API with OAuth (recommended)", color: "#7FA6D9" },
  { kind: "gmail_imap", title: "Gmail", sub: "IMAP / SMTP with app password", color: "#7FA6D9" },
  { kind: "microsoft", title: "Outlook / Microsoft 365", sub: "Microsoft Graph with OAuth", color: "#A89BE0" },
  { kind: "icloud", title: "iCloud Mail", sub: "IMAP / SMTP with app-specific password", color: "#E0B567" },
  { kind: "proton", title: "Proton Mail", sub: "Proton Mail Bridge container", color: "#8DB8A9" },
  { kind: "custom", title: "Other mailbox", sub: "Any IMAP / SMTP server", color: "#9B9890" },
];

function ConnectDialog({ oauth, onClose }: { oauth: OAuthStatus; onClose: () => void }) {
  const [kind, setKind] = useState<Kind | null>(null);
  const opt = OPTIONS.find((o) => o.kind === kind);
  return (
    <Modal title={opt ? `Connect ${opt.title}` : "Connect a mailbox"} onClose={onClose} wide={!!kind}>
      {!kind ? (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {OPTIONS.map((o) => (
            <button
              key={o.kind}
              type="button"
              onClick={() => setKind(o.kind)}
              className="bg-inner hover:bg-chip flex cursor-pointer items-center gap-3 rounded-2xl px-4 py-3.5 text-left"
            >
              <span
                className="text-ground grid h-7 w-7 shrink-0 place-items-center rounded-lg text-xs font-medium"
                style={{ background: o.color }}
              >
                {o.title[0]}
              </span>
              <span className="flex flex-col">
                <span>{o.title}</span>
                <span className="text-muted text-[12px]">{o.sub}</span>
              </span>
            </button>
          ))}
        </div>
      ) : kind === "google" || kind === "microsoft" ? (
        <OAuthForm provider={kind} status={oauth[kind]} onBack={() => setKind(null)} />
      ) : (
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

const code = "bg-ground rounded px-1 font-mono text-[12px]";

function OAuthForm({
  provider,
  status,
  onBack,
}: {
  provider: "google" | "microsoft";
  status: OAuthStatus["google"] | OAuthStatus["microsoft"];
  onBack: () => void;
}) {
  const [edit, setEdit] = useState(!status.configured);
  const [clientId, setClientId] = useState(status.clientId ?? "");
  const [secret, setSecret] = useState("");
  const [tenant, setTenant] = useState("tenant" in status ? status.tenant : "common");
  const [work, setWork] = useState(provider === "microsoft");
  const [err, setErr] = useState<string | null>(null);
  const [saved, setSaved] = useState(status.configured);
  const google = provider === "google";

  const guide = google ? (
    <Steps
      items={[
        <>
          Google Cloud Console → your project (the calendar one works) → APIs &amp; Services → enable <b>Gmail API</b>.
        </>,
        <>
          OAuth consent screen: add scopes <span className={code}>gmail.modify</span> and{" "}
          <span className={code}>gmail.send</span>, set publishing status to <b>In production</b> (tokens otherwise
          expire after 7 days). Google shows an &quot;unverified app&quot; warning once; that&apos;s expected for your
          own client.
        </>,
        <>Credentials → OAuth client (Web application) → add the redirect URI below.</>,
        <>Paste client id and secret here, then Connect.</>,
      ]}
    />
  ) : (
    <Steps
      items={[
        <>
          Entra admin center → App registrations (the calendar app works) → API permissions: delegated{" "}
          <span className={code}>Mail.ReadWrite</span>, <span className={code}>Mail.Send</span>,{" "}
          <span className={code}>offline_access</span>, <span className={code}>User.Read</span>.
        </>,
        <>Authentication → add a Web platform with the redirect URI below.</>,
        <>Certificates &amp; secrets → new client secret (optional for public clients).</>,
        <>
          Tenant: <span className={code}>common</span> for Outlook.com and 365, or your tenant id for 365 only.
        </>,
      ]}
    />
  );

  return (
    <div className="flex flex-col gap-4 text-sm">
      <div className="flex items-center gap-2">
        <span className="text-muted">
          {google ? "Uses your own Google Cloud OAuth client." : "Uses your own Entra app (Microsoft Graph)."}
        </span>
        <InfoTip label="Setup guide">{guide}</InfoTip>
      </div>
      <label className="flex flex-col gap-1">
        <span className="lbl">Redirect URI</span>
        <input
          readOnly
          value={status.redirectUri}
          className={cn(fld, "font-mono text-[12px]")}
          onFocus={(e) => e.currentTarget.select()}
        />
      </label>
      {edit ? (
        <div className="flex flex-col gap-3">
          <label className="flex flex-col gap-1">
            <span className="lbl">Client id</span>
            <input value={clientId} onChange={(e) => setClientId(e.target.value)} className={fld} autoComplete="off" />
          </label>
          <label className="flex flex-col gap-1">
            <span className="lbl">
              Client secret{status.configured ? " (leave empty to keep)" : google ? "" : " (optional)"}
            </span>
            <input
              type="password"
              value={secret}
              onChange={(e) => setSecret(e.target.value)}
              className={fld}
              autoComplete="off"
            />
          </label>
          {!google && (
            <label className="flex flex-col gap-1">
              <span className="lbl">Tenant</span>
              <input value={tenant} onChange={(e) => setTenant(e.target.value)} className={fld} />
            </label>
          )}
          <SoftButton
            className="self-start"
            onClick={async () => {
              const r = await saveOAuthClient(provider, { clientId, clientSecret: secret, tenant });
              if (!r.ok) return setErr(r.error);
              setErr(null);
              setSaved(true);
              setEdit(false);
            }}
          >
            Save client
          </SoftButton>
        </div>
      ) : (
        <p className="text-muted m-0">
          Client <span className={code}>{clientId}</span> is set.{" "}
          <button type="button" className="text-text cursor-pointer underline" onClick={() => setEdit(true)}>
            Change
          </button>
        </p>
      )}
      <Check checked={work} onChange={setWork}>
        This is my work account
      </Check>
      {err && <p className="text-accent m-0 text-[13px]">{err}</p>}
      <div className="flex gap-2">
        <SoftButton onClick={onBack}>Back</SoftButton>
        {saved ? (
          <a
            href={`/api/mail/oauth/${provider}${work ? "?work=1" : ""}`}
            className="bg-text text-ground rounded-full px-4 py-[7px] text-[13px] font-medium no-underline hover:bg-white"
          >
            Connect with {google ? "Google" : "Microsoft"}
          </a>
        ) : (
          <SoftButton primary disabled>
            Connect
          </SoftButton>
        )}
      </div>
    </div>
  );
}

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
      <p className="text-faint m-0 text-xs">
        The password is stored encrypted and only used to talk to your mail server.
      </p>
      {err && (
        <p className="text-accent m-0 text-[13px]" role="alert">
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
