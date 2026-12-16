"use client";
// "+ Connect calendar" (VITA-153): Continue with Google / Microsoft (one click once the install's
// sign-in is set up in Settings › Connections), guided iCloud (app-specific password) and Proton (share link).
import { useState } from "react";
import { ChevronRight } from "lucide-react";
import { ContinueButton, type ConnectReady } from "@/components/connections/ContinueButton";
import { Dialog } from "@/components/connections/Dialog";
import { IcloudModal, ProtonModal } from "@/components/connections/GuidedModals";
import { ProviderLogo } from "@/components/connections/ProviderLogo";
import { openSettings } from "@/components/settings/settings-nav";

type P = "google" | "microsoft" | "icloud" | "proton";

export function ConnectDialog({
  open,
  onClose,
  ready,
  active,
  reconnect,
}: {
  open: boolean;
  onClose: () => void;
  ready: ConnectReady;
  /** Modules on the dashboard (iCloud connects calendar and, if active, mail with one password). */
  active: ("calendar" | "mail")[];
  /** Reconnect an existing account (keeps its calendars and events). */
  reconnect?: { accountId: number; provider: P; label: string; accountName?: string | null } | null;
}) {
  const [guided, setGuided] = useState<"icloud" | "proton" | null>(null);
  if (!open) return null;
  const done = () => {
    setGuided(null);
    onClose();
  };
  if (guided === "icloud" || (reconnect?.provider === "icloud" && guided !== "proton"))
    return <IcloudModal active={active.length ? active : ["calendar"]} email={reconnect?.accountName ?? undefined} onClose={done} onDone={done} />;
  if (guided === "proton") return <ProtonModal onClose={done} onDone={done} />;

  const oauth = reconnect?.provider === "google" || reconnect?.provider === "microsoft" ? [reconnect.provider] : (["google", "microsoft"] as const);
  return (
    <Dialog title={reconnect ? `Reconnect ${reconnect.label}` : "Connect calendar"} onClose={onClose}>
      <p className="text-muted m-0 text-[13px]">
        {reconnect ? "Sign in again with the same account. Calendars and events are kept." : "Google and Microsoft connect with one sign-in, which also covers that account's mail when the Mail widget is on."}
      </p>
      <div className="flex flex-col gap-2">
        {oauth.map((p) => (
          <ContinueButton
            key={p}
            provider={p}
            ready={ready[p]}
            returnTo="/calendar"
            className="w-full"
            variant={reconnect ? "primary" : "outline"}
            onSetup={() => {
              onClose();
              openSettings(`connections.setup-${p}`);
            }}
          />
        ))}
      </div>
      {!ready.google || !ready.microsoft ? (
        <p className="text-faint m-0 text-[12px]">“Set up” opens a one-time guide in Settings › Connections; this install registers its own sign-in app once.</p>
      ) : null}
      {!reconnect && (
        <div className="flex flex-col gap-1">
          <GuidedRow provider="icloud" title="iCloud" sub="App-specific password, about a minute" onClick={() => setGuided("icloud")} />
          <GuidedRow provider="proton" title="Proton" sub="Share link, read-only" onClick={() => setGuided("proton")} />
        </div>
      )}
    </Dialog>
  );
}

function GuidedRow({ provider, title, sub, onClick }: { provider: P; title: string; sub: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="hover:bg-card-hover rounded-inner flex w-full cursor-pointer items-center gap-3 px-3 py-2.5 text-left transition-colors duration-150">
      <span className="bg-inner border-line rounded-inner grid h-8 w-8 shrink-0 place-items-center border">
        <ProviderLogo provider={provider} size={16} />
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="text-[14px]">Connect {title}</span>
        <span className="text-muted text-[12px]">{sub}</span>
      </span>
      <ChevronRight size={16} className="text-muted" aria-hidden />
    </button>
  );
}
