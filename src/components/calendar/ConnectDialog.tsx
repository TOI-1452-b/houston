"use client";
// "+ Connect calendar": Google / Microsoft (own OAuth client), iCloud (app-specific password), Proton (ICS link).
// Each provider has an ⓘ setup guide. Secrets are sent to a server action and stored encrypted.
import { useEffect, useRef, useState, useTransition } from "react";
import { cn } from "@/lib/cn";
import { Field, PillButton, fieldClass } from "@/components/ui/primitives";
import { InfoTip } from "./InfoTip";
import { connectIcloudAction, connectProtonAction, startOAuthAction } from "@/app/(app)/calendar/actions";

type P = "google" | "microsoft" | "icloud" | "proton";
const TABS: { id: P; label: string }[] = [
  { id: "google", label: "Google" },
  { id: "microsoft", label: "Microsoft" },
  { id: "icloud", label: "iCloud" },
  { id: "proton", label: "Proton" },
];

export function ConnectDialog({
  open,
  onClose,
  redirectUris,
  reconnect,
}: {
  open: boolean;
  onClose: () => void;
  redirectUris: { google: string; microsoft: string };
  /** Reconnect an existing OAuth account (keeps its calendars and events). */
  reconnect?: { accountId: number; provider: P; label: string } | null;
}) {
  const [tab, setTab] = useState<P>(reconnect?.provider ?? "google");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const dialog = useRef<HTMLDivElement>(null);
  const lastFocus = useRef<Element | null>(null);

  useEffect(() => {
    if (!open) return;
    lastFocus.current = document.activeElement;
    const content = document.getElementById("content");
    const prev = content?.style.overflow;
    if (content) content.style.overflow = "hidden";
    setTimeout(() => dialog.current?.querySelector<HTMLElement>("input,button[aria-selected=true]")?.focus(), 0);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
      if (e.key === "Tab" && dialog.current) {
        // Focus trap
        const els = [...dialog.current.querySelectorAll<HTMLElement>("button,input,select,textarea,a[href]")].filter((x) => !x.hasAttribute("disabled"));
        if (!els.length) return;
        const first = els[0];
        const last = els[els.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      if (content) content.style.overflow = prev ?? "";
      (lastFocus.current as HTMLElement | null)?.focus?.();
    };
  }, [open, onClose]);

  if (!open) return null;

  const submit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const s = (k: string) => String(fd.get(k) ?? "");
    setError(null);
    start(async () => {
      if (tab === "google" || tab === "microsoft") {
        const r = await startOAuthAction(tab, { label: s("label"), clientId: s("clientId"), clientSecret: s("clientSecret"), accountId: reconnect?.accountId });
        if (!r.ok) return setError(r.error);
        window.location.href = r.url;
        return;
      }
      const r = tab === "icloud" ? await connectIcloudAction({ label: s("label"), username: s("username"), password: s("password") }) : await connectProtonAction({ label: s("label"), url: s("url") });
      if (!r.ok) return setError(r.error);
      onClose();
    });
  };

  return (
    <div className="fixed inset-0 z-40 grid place-items-center bg-black/60 p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={dialog} role="dialog" aria-modal="true" aria-label="Connect calendar" className="bg-card border-border flex max-h-[90dvh] w-full max-w-[520px] flex-col gap-5 overflow-y-auto rounded-[24px] border p-7">
        <div className="flex items-center justify-between">
          <span className="text-[17px]">{reconnect ? `Reconnect ${reconnect.label}` : "Connect calendar"}</span>
          <button onClick={onClose} aria-label="Close" className="text-muted hover:text-text cursor-pointer text-xl leading-none">
            ×
          </button>
        </div>
        {!reconnect && (
          <div role="tablist" className="flex flex-wrap gap-1">
            {TABS.map((t) => (
              <button
                key={t.id}
                role="tab"
                aria-selected={tab === t.id}
                onClick={() => (setTab(t.id), setError(null))}
                className={cn("cursor-pointer rounded-full px-3.5 py-2 text-[13px] transition-colors", tab === t.id ? "bg-text text-ground" : "text-muted hover:text-text bg-inner")}
              >
                {t.label}
              </button>
            ))}
          </div>
        )}

        <form onSubmit={submit} className="flex flex-col gap-4" key={tab}>
          <div className="text-muted flex items-center gap-2 text-[13px]">
            <span>{INTRO[tab]}</span>
            <InfoTip label={`${TABS.find((t) => t.id === tab)!.label} setup guide`}>
              <Guide p={tab} redirectUris={redirectUris} />
            </InfoTip>
          </div>
          {!reconnect && <Field label="Name (optional)">
            <input name="label" className={fieldClass} placeholder={TABS.find((t) => t.id === tab)!.label} autoComplete="off" />
          </Field>}
          {(tab === "google" || tab === "microsoft") && (
            <>
              <Field label={tab === "google" ? "Client ID" : "Application (client) ID"}>
                <input name="clientId" required className={fieldClass} autoComplete="off" spellCheck={false} />
              </Field>
              <Field label="Client secret" hint="Stored encrypted. Never shown again or sent to Claude.">
                <input name="clientSecret" type="password" required className={fieldClass} autoComplete="off" />
              </Field>
              <RedirectHint uri={redirectUris[tab]} />
            </>
          )}
          {tab === "icloud" && (
            <>
              <Field label="Apple ID email">
                <input name="username" type="email" required className={fieldClass} autoComplete="off" />
              </Field>
              <Field label="App-specific password" hint="Not your normal Apple ID password. Format xxxx-xxxx-xxxx-xxxx. Stored encrypted.">
                <input name="password" type="password" required className={fieldClass} autoComplete="off" />
              </Field>
            </>
          )}
          {tab === "proton" && (
            <>
              <Field label="Share link (ICS)" hint="Read-only. Anyone with the link can read the calendar; it is stored encrypted and you can revoke it in Proton.">
                <input name="url" type="url" required className={fieldClass} placeholder="https://calendar.proton.me/api/calendar/v1/url/…" autoComplete="off" spellCheck={false} />
              </Field>
            </>
          )}
          {error && (
            <p role="alert" className="text-accent m-0 rounded-xl bg-[rgba(240,138,110,.1)] px-3.5 py-2.5 text-[13px]">
              {error}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <PillButton type="button" variant="ghost" onClick={onClose}>
              Cancel
            </PillButton>
            <PillButton type="submit" variant="primary" disabled={pending}>
              {pending ? "Connecting…" : tab === "google" ? "Connect Google" : tab === "microsoft" ? "Connect Microsoft" : tab === "icloud" ? "Connect iCloud" : "Add Proton calendar"}
            </PillButton>
          </div>
        </form>
      </div>
    </div>
  );
}

const INTRO: Record<P, string> = {
  google: "Two-way sync with your own Google Cloud OAuth client.",
  microsoft: "Two-way sync with live updates, using your own Entra app.",
  icloud: "Two-way sync over CalDAV with an app-specific password.",
  proton: "Read-only, via Proton's “Share with anyone” link.",
};

function RedirectHint({ uri }: { uri: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="bg-inner flex items-center gap-2 rounded-xl px-3.5 py-2.5">
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="lbl">Redirect URI</span>
        <code className="truncate font-mono text-[12px]">{uri}</code>
      </span>
      <PillButton
        type="button"
        size="sm"
        variant="soft"
        onClick={() => {
          void navigator.clipboard?.writeText(uri);
          setCopied(true);
        }}
      >
        {copied ? "Copied" : "Copy"}
      </PillButton>
    </div>
  );
}

function Guide({ p, redirectUris }: { p: P; redirectUris: { google: string; microsoft: string } }) {
  const ol = "m-0 flex list-decimal flex-col gap-1.5 pl-5";
  if (p === "google")
    return (
      <ol className={ol}>
        <li>Google Cloud console: create a project and enable the <b>Google Calendar API</b>.</li>
        <li>
          OAuth consent screen: <b>External</b>, publishing status <b>In production</b> (in “Testing” the refresh token expires after 7 days).
        </li>
        <li>
          Credentials → OAuth client → <b>Web application</b>, redirect URI <code className="break-all">{redirectUris.google}</code>
        </li>
        <li>
          Paste client ID and secret, click <b>Connect Google</b>, accept the “unverified app” screen once.
        </li>
      </ol>
    );
  if (p === "microsoft")
    return (
      <ol className={ol}>
        <li>
          Entra admin center → App registrations → New, account type <b>any organizational directory + personal Microsoft accounts</b>.
        </li>
        <li>
          Redirect URI (Web) <code className="break-all">{redirectUris.microsoft}</code>
        </li>
        <li>Certificates &amp; secrets → New client secret. API permissions: Calendars.ReadWrite, offline_access, User.Read (delegated).</li>
        <li>
          Paste client ID and secret, click <b>Connect Microsoft</b>.
        </li>
        <li>Work account blocked? Your IT admin may have to approve the app.</li>
      </ol>
    );
  if (p === "icloud")
    return (
      <ol className={ol}>
        <li>Open account.apple.com and sign in.</li>
        <li>
          Sign-In and Security → <b>App-Specific Passwords</b> → generate one named “Command Center”.
        </li>
        <li>Paste your Apple ID email and that password here. Your normal password won&apos;t work.</li>
      </ol>
    );
  return (
    <ol className={ol}>
      <li>Proton Calendar on the web → Settings → Calendars.</li>
      <li>
        Pick the calendar → <b>Share with anyone</b> → Create link → <b>Full view</b> → copy. (Needs a paid Proton plan.)
      </li>
      <li>Paste the link here. Proton has no API, so this calendar is read-only and syncs every 15 min.</li>
      <li>Anyone with the link can read the calendar. It&apos;s stored encrypted; revoke it in Proton any time.</li>
    </ol>
  );
}
