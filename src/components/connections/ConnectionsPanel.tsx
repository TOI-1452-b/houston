"use client";
// Settings › Connections (VITA-153): add accounts, account cards, one-time sign-in setup.
import { useCallback, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Check, ChevronDown, Copy, ExternalLink } from "lucide-react";
import { Chip, Field, PillButton, fieldClass } from "@/components/ui/primitives";
import { Segmented } from "@/components/ui/controls";
import { DateText } from "@/components/ui/date";
import { cn } from "@/lib/cn";
import { disconnectAction, disconnectGuidedAction, saveAppClientAction, testSetupAction } from "@/server/connections/actions";
import type { ConnectionCard } from "@/server/connections";
import type { ClientStatus } from "@/server/connections/client";
import { ContinueButton } from "./ContinueButton";
import { useSettingsHref } from "@/components/settings/SettingsLink";
import { openSettings } from "@/components/settings/settings-nav";
import { Dialog, ErrorNote, OkNote, Steps } from "./Dialog";
import { IcloudModal, ProtonModal } from "./GuidedModals";
import { ProviderLogo, PROVIDER_TITLE } from "./ProviderLogo";

type Mod = "calendar" | "mail";
type Flash = { tone: "ok" | "error"; text: string; link?: { href: string; label: string } } | null;
type Setup = { google: ClientStatus; microsoft: ClientStatus };

export function ConnectionsPanel({ cards, setup, active, scopes }: { cards: ConnectionCard[]; setup: Setup; active: Mod[]; scopes: { google: string[]; microsoft: string[] } }) {
  const router = useRouter();
  const params = useSearchParams();
  // Result of the OAuth round trip (?connected / ?connectError).
  // Only when the round trip started here (Mail › Mailboxes reads its own result).
  const mine = (params.get("settings") ?? "").startsWith("connections");
  const [flash, setFlash] = useState<Flash>(() => {
    if (!mine) return null;
    const err = params.get("connectError");
    if (err) return { tone: "error", text: err };
    if (!params.get("connected")) return null;
    const c = cards.find((x) => x.connectionId === Number(params.get("connection")));
    return { tone: "ok", text: c ? connectedText(c) : "Account connected. The first sync runs in the background." };
  });
  const [modal, setModal] = useState<{ kind: "icloud"; email?: string } | { kind: "proton" } | { kind: "disconnect"; card: ConnectionCard } | null>(null);
  const [open, setOpen] = useState<{ google: boolean; microsoft: boolean }>({ google: !setup.google.configured && !setup.microsoft.configured, microsoft: false });

  // Clean the URL once the result is shown, so a reload or refresh doesn't repeat it.
  useEffect(() => {
    const q = new URLSearchParams(location.search);
    if (!mine || (!q.has("connectError") && !q.has("connected"))) return;
    ["connectError", "connected", "connection"].forEach((k) => q.delete(k));
    const qs = q.toString();
    router.replace(`${location.pathname}${qs ? `?${qs}` : ""}${location.hash}`, { scroll: false });
  }, [router, mine]);

  // "Set up Google sign-in" links open the modal at connections.setup-google: open that guide
  // (the modal scrolls to it and highlights it).
  const setupTarget = /^connections\.setup-(google|microsoft)$/.exec(params.get("settings") ?? "")?.[1] as
    "google" | "microsoft" | undefined;
  const [seenTarget, setSeenTarget] = useState<string | undefined>(undefined);
  if (setupTarget !== seenTarget) {
    setSeenTarget(setupTarget);
    if (setupTarget) setOpen((o) => ({ ...o, [setupTarget]: true }));
  }
  const showSetup = (p: "google" | "microsoft") => openSettings(`connections.setup-${p}`);
  // OAuth comes back to this page with the modal open at Connections.
  const returnTo = useSettingsHref("connections");

  const done = useCallback(
    (f: Flash) => {
      setModal(null);
      setFlash(f);
      router.refresh();
    },
    [router],
  );

  const ms = setup.microsoft;
  const ready = { google: setup.google.configured, microsoft: ms.configured };

  return (
    <div className="flex flex-col gap-6">
      {flash && (
        <div className={cn("rounded-inner flex flex-wrap items-center gap-x-3 gap-y-1 px-3.5 py-2.5 text-[13px]", flash.tone === "ok" ? "text-ok bg-ok-soft" : "text-bad bg-bad-soft")} role={flash.tone === "error" ? "alert" : "status"}>
          <span className="min-w-0 flex-1">{flash.text}</span>
          {flash.link && (
            <a href={flash.link.href} target="_blank" rel="noreferrer" className="text-text inline-flex items-center gap-1 underline-offset-2 hover:underline">
              {flash.link.label}
              <ExternalLink size={12} aria-hidden />
            </a>
          )}
          <button type="button" onClick={() => setFlash(null)} className="text-muted hover:text-text cursor-pointer text-[12px] transition-colors duration-150">
            Dismiss
          </button>
        </div>
      )}

      {ms.configured && ms.secretDaysLeft != null && ms.secretDaysLeft <= 30 && (
        <ErrorNote>
          {ms.secretDaysLeft <= 0
            ? "The Microsoft client secret has expired, so Outlook calendars and mail stopped syncing. Create a new secret in Microsoft Entra and paste it under Microsoft sign-in below."
            : `The Microsoft client secret expires in ${ms.secretDaysLeft} ${ms.secretDaysLeft === 1 ? "day" : "days"}. Create a new one in Microsoft Entra and paste it under Microsoft sign-in below.`}
        </ErrorNote>
      )}

      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap gap-2 max-sm:[&>*]:w-full">
          <ContinueButton
            provider="google"
            ready={ready.google}
            returnTo={returnTo}
            onSetup={() => showSetup("google")}
          />
          <ContinueButton
            provider="microsoft"
            ready={ready.microsoft}
            returnTo={returnTo}
            onSetup={() => showSetup("microsoft")}
          />
          <PillButton type="button" onClick={() => setModal({ kind: "icloud" })}>
            <ProviderLogo provider="icloud" size={16} />
            Connect iCloud
          </PillButton>
          <PillButton type="button" onClick={() => setModal({ kind: "proton" })}>
            <ProviderLogo provider="proton" size={16} />
            Connect Proton
          </PillButton>
        </div>
        <p className="text-muted m-0 text-[12px]">
          {active.length
            ? `One sign-in covers ${active.length === 2 ? "calendar and mail" : active[0]} of that account. Add as many accounts as you like.`
            : "Add the Calendar or Mail widget to the dashboard first: access is only asked for modules you use."}
        </p>
      </div>

      {cards.length ? (
        <ul id="connections-accounts" className="m-0 flex list-none flex-col gap-3 p-0" aria-label="Connected accounts">
          {cards.map((c) => (
            <AccountCard key={c.key} c={c} ready={ready} onReconnectGuided={(email) => setModal(c.provider === "icloud" ? { kind: "icloud", email } : { kind: "proton" })} onDisconnect={() => setModal({ kind: "disconnect", card: c })} />
          ))}
        </ul>
      ) : (
        <p id="connections-accounts" className="text-muted bg-inner rounded-inner m-0 px-4 py-3.5 text-[13px]">
          No accounts yet. Continue with Google or Microsoft, or connect iCloud or Proton, to bring in calendars and
          mail.
        </p>
      )}

      <div className="flex flex-col gap-2">
        <h3 className="m-0 text-[14px] font-medium">Sign-in setup</h3>
        <p className="text-muted m-0 text-[13px]">
          Google and Microsoft only send sign-ins back to apps registered with them, so this install registers its own app once. It takes about ten minutes per provider; after that, every account is one click.
        </p>
        <SetupRow provider="google" status={setup.google} scopes={scopes.google} open={open.google} onToggle={() => setOpen((o) => ({ ...o, google: !o.google }))} onSaved={() => router.refresh()} />
        <SetupRow provider="microsoft" status={ms} scopes={scopes.microsoft} open={open.microsoft} onToggle={() => setOpen((o) => ({ ...o, microsoft: !o.microsoft }))} onSaved={() => router.refresh()} />
      </div>

      {modal?.kind === "icloud" && <IcloudModal active={active} email={modal.email} onClose={() => setModal(null)} onDone={(text) => done({ tone: "ok", text })} />}
      {modal?.kind === "proton" && <ProtonModal onClose={() => setModal(null)} onDone={(text) => done({ tone: "ok", text })} />}
      {modal?.kind === "disconnect" && <DisconnectDialog card={modal.card} onClose={() => setModal(null)} onDone={done} />}
    </div>
  );
}

function connectedText(c: ConnectionCard) {
  const parts: string[] = [];
  if (c.calendar.linked) parts.push(c.calendar.names.length ? `found ${c.calendar.names.length === 1 ? "1 calendar" : `${c.calendar.names.length} calendars`} (${c.calendar.names.slice(0, 4).join(", ")}${c.calendar.names.length > 4 ? ", …" : ""})` : "found no calendars yet");
  if (c.mail.linked) parts.push("mail is syncing");
  return `${c.email} is connected${parts.length ? `: ${parts.join(", ")}` : ""}.`;
}

/* ---------------- Account card ---------------- */

const STATUS_TONE = { connected: "ok", syncing: "neutral", reconnect: "accent", error: "accent" } as const;

function AccountCard({ c, ready, onDisconnect, onReconnectGuided }: { c: ConnectionCard; ready: { google: boolean; microsoft: boolean }; onDisconnect: () => void; onReconnectGuided: (email: string) => void }) {
  const oauth = c.kind === "oauth";
  const p = c.provider as "google" | "microsoft";
  const returnTo = useSettingsHref("connections");
  const reconnect = oauth ? (
    <ContinueButton
      provider={p}
      ready={ready[p]}
      connectionId={c.connectionId!}
      returnTo={returnTo}
      label="Reconnect"
      size="sm"
      variant={c.status === "reconnect" ? "primary" : "outline"}
    />
  ) : c.provider === "icloud" ? (
    <PillButton size="sm" variant={c.status === "reconnect" ? "primary" : "outline"} onClick={() => onReconnectGuided(c.email)}>
      Reconnect
    </PillButton>
  ) : null;
  return (
    <li className="bg-inner border-line rounded-inner flex flex-col gap-3 border px-4 py-4 sm:px-5">
      <div className="flex min-w-0 items-start gap-3">
        <span className="bg-card border-border rounded-inner grid h-9 w-9 shrink-0 place-items-center border" title={PROVIDER_TITLE[c.provider]}>
          <ProviderLogo provider={c.provider} size={18} />
        </span>
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="line-clamp-2 text-[14px] break-all" title={c.email}>
            {c.email}
          </span>
          <span className="text-muted text-[12px]">
            {PROVIDER_TITLE[c.provider]}
            {c.work ? " work account" : c.provider === "microsoft" ? " personal account" : ""}
          </span>
        </div>
        <Chip tone={STATUS_TONE[c.status]} dot>
          {c.statusText}
        </Chip>
      </div>

      <div className="grid gap-2 text-[13px] sm:grid-cols-2">
        <ModuleLine label="Calendar" on={c.calendar.linked} detail={c.calendar.linked ? (c.calendar.names.length ? c.calendar.names.join(", ") : "No calendars picked") : null} />
        <ModuleLine label="Mail" on={c.mail.linked} detail={c.mail.linked ? (c.mail.address ?? "") : null} />
      </div>

      {c.missing.length > 0 && oauth && c.status !== "reconnect" && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-[13px]">
          <span className="text-muted">
            {c.missing.includes("mail") && c.missing.includes("calendar")
              ? "Calendar and mail are"
              : c.missing[0] === "mail"
                ? "Mail is"
                : "Calendar is"}{" "}
            on your dashboard but not allowed for this account yet.
          </span>
          <ContinueButton
            provider={p}
            ready={ready[p]}
            connectionId={c.connectionId!}
            modules={c.missing}
            returnTo={returnTo}
            label={`Allow ${c.missing.join(" and ")}`}
            size="sm"
            variant="primary"
          />
        </div>
      )}

      {c.error && <p className="text-bad m-0 text-[13px]">{c.error}</p>}

      <div className="text-muted flex flex-col gap-1 text-[12px]">
        <span>
          Last sync: {c.lastSync ? <DateText value={c.lastSync} time className="text-text num font-mono" /> : "not yet"}
        </span>
        {c.permissions.length > 0 && <span>Access: {c.permissions.join(", ")}</span>}
      </div>

      <div className="flex flex-wrap gap-2">
        {reconnect}
        <PillButton size="sm" variant="ghost" onClick={onDisconnect}>
          Disconnect
        </PillButton>
      </div>
    </li>
  );
}

function ModuleLine({ label, on, detail }: { label: string; on: boolean; detail: string | null }) {
  return (
    <div className="flex min-w-0 items-start gap-2">
      <span className={cn("rounded-chip mt-0.5 grid h-4 w-4 shrink-0 place-items-center border-[1.5px]", on ? "bg-blue border-blue text-card" : "border-border-strong bg-card text-faint")} aria-hidden>
        {on ? <Check size={11} strokeWidth={3} /> : null}
      </span>
      <span className="flex min-w-0 flex-col">
        <span>
          {label}
          <span className="sr-only">{on ? " connected" : " not connected"}</span>
        </span>
        {detail ? (
          <span className="text-muted line-clamp-2 text-[12px]" title={detail}>
            {detail}
          </span>
        ) : (
          <span className="text-faint text-[12px]">Not connected</span>
        )}
      </span>
    </div>
  );
}

/* ---------------- Disconnect ---------------- */

function DisconnectDialog({ card, onClose, onDone }: { card: ConnectionCard; onClose: () => void; onDone: (f: Flash) => void }) {
  const [keep, setKeep] = useState<"keep" | "delete">("keep");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const what = [card.calendar.linked && "calendars and events", card.mail.linked && "mail"].filter(Boolean).join(" and ") || "data";
  const intro =
    card.provider === "google"
      ? "Access is revoked at Google and the stored token is deleted here."
      : card.provider === "microsoft"
        ? "The stored token is deleted here. Microsoft has no way for apps to revoke access, so a page opens where you remove it."
        : card.provider === "icloud"
          ? "The app-specific password is deleted here. Revoke it in your Apple account afterwards."
          : "The stored link or Bridge password is deleted here.";
  const submit = async () => {
    setBusy(true);
    setErr(null);
    const r =
      card.kind === "oauth"
        ? await disconnectAction(card.connectionId!, keep === "keep")
        : await disconnectGuidedAction({ provider: card.kind, calendarAccountIds: card.calendar.accountIds, mailAccountIds: card.mail.accountIds }, keep === "keep");
    setBusy(false);
    if (!r.ok) return setErr(r.error);
    onDone({ tone: "ok", text: r.data.message, link: r.data.manualUrl ? { href: r.data.manualUrl, label: card.provider === "icloud" ? "Open Apple account" : card.provider === "microsoft" ? "Remove app at Microsoft" : "Open account page" } : undefined });
  };
  return (
    <Dialog title={`Disconnect ${card.email}?`} onClose={onClose}>
      <p className="text-muted m-0 text-[13px]">{intro}</p>
      <Segmented
        label="Synced data"
        value={keep}
        onChange={setKeep}
        options={[
          { value: "keep", label: "Keep synced data" },
          { value: "delete", label: "Delete synced data" },
        ]}
        className="self-start"
      />
      <p className="text-muted m-0 text-[13px]">
        {keep === "keep" ? `The ${what} stay in the dashboard as last synced and stop updating.` : `The ${what} of this account are removed from the dashboard. Nothing is deleted at ${PROVIDER_TITLE[card.provider]}.`}
      </p>
      {err && <ErrorNote>{err}</ErrorNote>}
      <div className="flex justify-end gap-2">
        <PillButton type="button" variant="ghost" onClick={onClose} data-autofocus>
          Cancel
        </PillButton>
        <PillButton type="button" variant="danger" disabled={busy} onClick={submit}>
          {busy ? "Disconnecting…" : "Disconnect"}
        </PillButton>
      </div>
    </Dialog>
  );
}

/* ---------------- One-time setup ---------------- */

function CopyField({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="bg-inner border-line rounded-inner flex min-w-0 items-center gap-2 border px-3.5 py-2.5">
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="text-muted text-[12px]">{label}</span>
        <code className="truncate font-mono text-[12px]" title={value} translate="no">
          {value}
        </code>
      </span>
      <PillButton
        type="button"
        size="sm"
        variant="soft"
        aria-label={`Copy ${label.toLowerCase()}`}
        onClick={() => {
          void navigator.clipboard?.writeText(value);
          setCopied(true);
          setTimeout(() => setCopied(false), 2000);
        }}
      >
        {copied ? <Check size={13} aria-hidden /> : <Copy size={13} aria-hidden />}
        {copied ? "Copied" : "Copy"}
      </PillButton>
    </div>
  );
}

function Ext({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className="text-text inline-flex items-center gap-1 underline-offset-2 hover:underline">
      {children}
      <ExternalLink size={12} aria-hidden />
    </a>
  );
}

function SetupRow({ provider, status, scopes, open, onToggle, onSaved }: { provider: "google" | "microsoft"; status: ClientStatus; scopes: string[]; open: boolean; onToggle: () => void; onSaved: () => void }) {
  const [clientId, setClientId] = useState(status.clientId ?? "");
  const [secret, setSecret] = useState("");
  const [expires, setExpires] = useState(status.secretExpiresAt ?? "");
  const [busy, setBusy] = useState<"save" | "test" | null>(null);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  const google = provider === "google";
  const name = PROVIDER_TITLE[provider];
  const panelId = `setup-${provider}-panel`;

  const chip = !status.configured ? (
    <Chip tone="muted">Not set up</Chip>
  ) : status.secretDaysLeft != null && status.secretDaysLeft <= 30 ? (
    <Chip tone="accent">{status.secretDaysLeft <= 0 ? "Secret expired" : "Secret expires soon"}</Chip>
  ) : (
    <Chip tone="ok">Client saved</Chip>
  );

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy("save");
    setResult(null);
    const r = await saveAppClientAction(provider, { clientId, clientSecret: secret, ...(google ? {} : { secretExpiresAt: expires || null }) });
    setBusy(null);
    if (!r.ok) return setResult({ ok: false, message: r.error });
    setSecret("");
    setResult(r.data.ok ? { ok: true, message: `Saved. ${r.data.message}` } : { ok: false, message: `Saved, but the test failed: ${r.data.message}` });
    onSaved();
  };
  const test = async () => {
    setBusy("test");
    setResult(null);
    const r = await testSetupAction(provider);
    setBusy(null);
    setResult(r.ok ? r.data : { ok: false, message: r.error });
  };

  return (
    <div id={`setup-${provider}`} className="bg-inner border-line rounded-inner scroll-mt-16 border md:scroll-mt-6">
      <button type="button" onClick={onToggle} aria-expanded={open} aria-controls={panelId} className="hover:bg-card-hover rounded-inner flex w-full cursor-pointer items-center gap-3 px-4 py-3.5 text-left transition-colors duration-150">
        <ProviderLogo provider={provider} size={18} />
        <span className="min-w-0 flex-1 text-[14px]">{name} sign-in</span>
        {chip}
        <ChevronDown size={16} aria-hidden className={cn("text-muted transition-transform duration-150 motion-reduce:transition-none", open && "rotate-180")} />
      </button>
      {open && (
        <div id={panelId} className="flex flex-col gap-4 px-4 pb-4 sm:px-5">
          {google ? (
            <Steps>
              <li>
                <Ext href="https://console.cloud.google.com/projectcreate">Create a Google Cloud project</Ext>, for example “Command Center”. It is free.
              </li>
              <li>
                Turn on the <Ext href="https://console.cloud.google.com/apis/library/calendar-json.googleapis.com">Google Calendar API</Ext> and the{" "}
                <Ext href="https://console.cloud.google.com/apis/library/gmail.googleapis.com">Gmail API</Ext>.
              </li>
              <li>
                Open <Ext href="https://console.cloud.google.com/auth/overview">Google Auth Platform</Ext>, click <b>Get started</b>, set the audience to <b>External</b>.
              </li>
              <li>
                Under <b>Data access</b>, add these scopes: <span className="text-text">{scopes.join(", ")}</span>.
              </li>
              <li>
                Under <b>Audience</b>, click <b>Publish app</b> so the status is <b>In production</b>. In “Testing”, Google ends access after 7 days.
              </li>
              <li>
                Under <b>Clients</b>, create a client of type <b>Web application</b> and add this authorized redirect URI:
                <div className="mt-2">
                  <CopyField label="Redirect URI" value={status.redirectUri} />
                </div>
              </li>
              <li>Paste the client ID and secret below and save.</li>
            </Steps>
          ) : (
            <Steps>
              <li>
                Open <Ext href="https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade">App registrations in Microsoft Entra</Ext> and choose <b>New registration</b>. It is free; any
                Microsoft account works.
              </li>
              <li>
                Name it “Command Center”. Supported account types: <b>Accounts in any organizational directory and personal Microsoft accounts</b>.
              </li>
              <li>
                Redirect URI: platform <b>Web</b>, this address:
                <div className="mt-2">
                  <CopyField label="Redirect URI" value={status.redirectUri} />
                </div>
              </li>
              <li>
                Under <b>API permissions</b>, add Microsoft Graph delegated permissions: <span className="text-text">{scopes.join(", ")}</span>.
              </li>
              <li>
                Under <b>Certificates &amp; secrets</b>, create a client secret. Copy its <b>Value</b> (not the Secret ID) and note the expiry date.
              </li>
              <li>
                Paste the <b>Application (client) ID</b> from the Overview page, the secret and its expiry date below.
              </li>
            </Steps>
          )}
          <p className="text-muted m-0 text-[12px]">
            {google
              ? "Google shows “Google hasn't verified this app” when you sign in. That's expected for your own install: click Advanced, then Go to Command Center."
              : "Work accounts: some organisations only let an admin approve new apps. The sign-in then says so; ask your IT admin to grant consent."}
          </p>
          <form onSubmit={save} className="flex flex-col gap-3">
            <div className={cn("grid gap-3", google ? "sm:grid-cols-2" : "sm:grid-cols-3")}>
              <Field label={google ? "Client ID" : "Application (client) ID"}>
                <input value={clientId} onChange={(e) => setClientId(e.target.value)} className={fieldClass} autoComplete="off" spellCheck={false} name={`${provider}-client-id`} required />
              </Field>
              <Field label="Client secret" hint={status.hasSecret ? "Saved. Leave empty to keep it." : "Stored encrypted, never shown again."}>
                <input type="password" value={secret} onChange={(e) => setSecret(e.target.value)} className={fieldClass} autoComplete="off" name={`${provider}-client-secret`} required={!status.hasSecret} />
              </Field>
              {!google && (
                <Field label="Secret expires" hint="You get a reminder 30 days before.">
                  <input type="date" value={expires} onChange={(e) => setExpires(e.target.value)} className={cn(fieldClass, "font-mono")} name="microsoft-secret-expires" />
                </Field>
              )}
            </div>
            {result && (result.ok ? <OkNote>{result.message}</OkNote> : <ErrorNote>{result.message}</ErrorNote>)}
            <div className="flex flex-wrap gap-2">
              <PillButton type="submit" variant="primary" disabled={!!busy}>
                {busy === "save" ? "Saving…" : "Save and test"}
              </PillButton>
              {status.configured && (
                <PillButton type="button" disabled={!!busy} onClick={test}>
                  {busy === "test" ? "Testing…" : "Test"}
                </PillButton>
              )}
            </div>
          </form>
          <p className="text-faint m-0 text-[12px]">Tokens stay on this server and go straight to {name}, with no relay in between.</p>
        </div>
      )}
    </div>
  );
}
