"use client";
// Guided setup for providers without a sign-in flow (VITA-153): iCloud (app-specific password,
// one for CalDAV + IMAP/SMTP) and Proton (calendar share link, mail through Bridge).
// Every flow checks first and shows what it found, then saves.
import { useState } from "react";
import { ExternalLink } from "lucide-react";
import { Field, PillButton, fieldClass } from "@/components/ui/primitives";
import { Segmented, Toggle } from "@/components/ui/controls";
import {
  connectIcloudAction,
  connectProtonBridgeAction,
  connectProtonCalendarAction,
  detectIcloudAction,
  detectProtonBridgeAction,
  detectProtonCalendarAction,
} from "@/server/connections/actions";
import { Dialog, ErrorNote, OkNote, Steps, code } from "./Dialog";

type Mod = "calendar" | "mail";

function Found({ calendars, folders }: { calendars?: string[] | null; folders?: string[] | null }) {
  const list = (xs: string[]) => (xs.length > 6 ? `${xs.slice(0, 6).join(", ")} and ${xs.length - 6} more` : xs.join(", "));
  return (
    <OkNote>
      <span className="text-text font-medium">That works.</span>
      {calendars && (
        <span className="mt-1 block">
          {calendars.length ? `Calendars: ${list(calendars)}.` : "No calendars found on this account."}
        </span>
      )}
      {folders && <span className="mt-1 block">{folders.length ? `Mail folders: ${list(folders)}.` : "No mail folders found."}</span>}
    </OkNote>
  );
}

function ModulePicker({ value, onChange, active }: { value: Mod[]; onChange: (v: Mod[]) => void; active: Mod[] }) {
  const set = (m: Mod, on: boolean) => onChange(on ? [...new Set([...value, m])] : value.filter((x) => x !== m));
  return (
    <div className="bg-inner border-line rounded-inner flex flex-col gap-3 border px-4 py-3.5">
      {(["calendar", "mail"] as Mod[]).map((m) => (
        <Toggle
          key={m}
          checked={value.includes(m)}
          onChange={(v) => set(m, v)}
          label={m === "calendar" ? "Calendar" : "Mail"}
          description={!active.includes(m) ? "The widget is not on the dashboard yet" : m === "calendar" ? "Two-way sync over CalDAV" : "Read and send over IMAP and SMTP"}
        />
      ))}
    </div>
  );
}

/* ---------------- iCloud ---------------- */

export function IcloudModal({ onClose, onDone, active, email: initialEmail }: { onClose: () => void; onDone: (msg: string) => void; active: Mod[]; email?: string }) {
  const [email, setEmail] = useState(initialEmail ?? "");
  const [mailAddress, setMailAddress] = useState("");
  const [password, setPassword] = useState("");
  const [mods, setMods] = useState<Mod[]>(active.length ? active : ["calendar", "mail"]);
  const [found, setFound] = useState<{ calendars: string[] | null; folders: string[] | null } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<"check" | "save" | null>(null);
  const needsMailAddress = mods.includes("mail") && !!email && !/@(icloud|me|mac)\.com$/i.test(email.trim());
  const input = { email, mailAddress: needsMailAddress ? mailAddress : undefined, password, modules: mods };
  const edit = <T,>(set: (v: T) => void) => (v: T) => (set(v), setFound(null), setErr(null));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    if (!found) {
      setBusy("check");
      const r = await detectIcloudAction(input);
      setBusy(null);
      return r.ok ? setFound(r.data) : setErr(r.error);
    }
    setBusy("save");
    const r = await connectIcloudAction(input);
    setBusy(null);
    if (!r.ok) return setErr(r.error);
    onDone(`iCloud ${mods.length === 2 ? "calendar and mail are" : mods[0] === "calendar" ? "calendar is" : "mail is"} connected. The first sync runs in the background.`);
  };

  return (
    <Dialog title={initialEmail ? `Reconnect iCloud` : "Connect iCloud"} onClose={onClose} wide>
      <p className="text-muted m-0 text-[13px]">Apple has no sign-in button for other apps. An app-specific password takes about a minute and works for calendar and mail.</p>
      <Steps>
        <li>
          Open your Apple account, go to <b>Sign-In and Security</b>, then <b>App-Specific Passwords</b>.{" "}
          <a href="https://account.apple.com/account/manage" target="_blank" rel="noreferrer" className="text-text inline-flex items-center gap-1 underline-offset-2 hover:underline">
            Open account.apple.com
            <ExternalLink size={12} aria-hidden />
          </a>
        </li>
        <li>
          Create a password named <b>Command Center</b>. Apple shows it once.
        </li>
        <li>Paste it below with your Apple ID email.</li>
      </Steps>
      <form onSubmit={submit} className="flex flex-col gap-4">
        <ModulePicker value={mods} onChange={edit(setMods)} active={active} />
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Apple ID email">
            <input type="email" required value={email} onChange={(e) => edit(setEmail)(e.target.value)} className={fieldClass} autoComplete="username" spellCheck={false} name="apple-id" />
          </Field>
          <Field label="App-specific password" hint="xxxx-xxxx-xxxx-xxxx, not your Apple ID password">
            <input type="password" required value={password} onChange={(e) => edit(setPassword)(e.target.value)} className={fieldClass} autoComplete="off" name="app-password" spellCheck={false} />
          </Field>
          {needsMailAddress && (
            <Field label="iCloud Mail address" hint="Your …@icloud.com address" className="sm:col-span-2">
              <input type="email" required value={mailAddress} onChange={(e) => edit(setMailAddress)(e.target.value)} className={fieldClass} autoComplete="off" spellCheck={false} name="icloud-mail" placeholder="name@icloud.com" />
            </Field>
          )}
        </div>
        <p className="text-faint m-0 text-[12px]">
          Servers are filled in for you: calendar <span className={code}>caldav.icloud.com</span>, mail <span className={code}>imap.mail.me.com</span> and{" "}
          <span className={code}>smtp.mail.me.com</span>.
        </p>
        {err && <ErrorNote>{err}</ErrorNote>}
        {found && <Found {...found} />}
        <div className="flex justify-end gap-2">
          <PillButton type="button" variant="ghost" onClick={onClose}>
            Cancel
          </PillButton>
          <PillButton type="submit" variant="primary" disabled={!!busy || !mods.length}>
            {busy === "check" ? "Checking…" : busy === "save" ? "Connecting…" : found ? "Connect iCloud" : "Check"}
          </PillButton>
        </div>
      </form>
    </Dialog>
  );
}

/* ---------------- Proton ---------------- */

export function ProtonModal({ onClose, onDone, initial = "calendar" }: { onClose: () => void; onDone: (msg: string) => void; initial?: Mod }) {
  const [tab, setTab] = useState<Mod>(initial);
  return (
    <Dialog title="Connect Proton" onClose={onClose} wide>
      <p className="text-muted m-0 text-[13px]">Proton has no API for other apps. The calendar comes in through a share link (read-only), mail through Proton Mail Bridge.</p>
      <Segmented
        label="Proton service"
        value={tab}
        onChange={setTab}
        options={[
          { value: "calendar", label: "Calendar" },
          { value: "mail", label: "Mail" },
        ]}
        className="self-start"
      />
      {tab === "calendar" ? <ProtonCalendar onClose={onClose} onDone={onDone} /> : <ProtonMail onClose={onClose} onDone={onDone} />}
    </Dialog>
  );
}

function ProtonCalendar({ onClose, onDone }: { onClose: () => void; onDone: (m: string) => void }) {
  const [url, setUrl] = useState("");
  const [found, setFound] = useState<string[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<"check" | "save" | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    if (!found) {
      setBusy("check");
      const r = await detectProtonCalendarAction(url);
      setBusy(null);
      return r.ok ? setFound(r.data.calendars) : setErr(r.error);
    }
    setBusy("save");
    const r = await connectProtonCalendarAction(url);
    setBusy(null);
    if (!r.ok) return setErr(r.error);
    onDone("Proton calendar added. It is read-only and refreshes every 15 minutes.");
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <Steps>
        <li>
          Open <b>Proton Calendar</b> on the web, then <b>Settings › Calendars</b>.
        </li>
        <li>
          Next to the calendar choose <b>Share</b>, then <b>Share with anyone</b>, <b>Full view</b>, and copy the link. Sharing needs a paid Proton plan.
        </li>
        <li>Paste the link here. Anyone with it can read the calendar; it is stored encrypted and you can delete it in Proton any time.</li>
      </Steps>
      <Field label="Share link">
        <input type="url" required value={url} onChange={(e) => (setUrl(e.target.value), setFound(null), setErr(null))} className={fieldClass} placeholder="https://calendar.proton.me/api/calendar/v1/url/…" autoComplete="off" spellCheck={false} name="ics-url" />
      </Field>
      {err && <ErrorNote>{err}</ErrorNote>}
      {found && <Found calendars={found} />}
      <div className="flex justify-end gap-2">
        <PillButton type="button" variant="ghost" onClick={onClose}>
          Cancel
        </PillButton>
        <PillButton type="submit" variant="primary" disabled={!!busy}>
          {busy === "check" ? "Checking…" : busy === "save" ? "Adding…" : found ? "Add calendar" : "Check"}
        </PillButton>
      </div>
    </form>
  );
}

function ProtonMail({ onClose, onDone }: { onClose: () => void; onDone: (m: string) => void }) {
  const [address, setAddress] = useState("");
  const [password, setPassword] = useState("");
  const [found, setFound] = useState<string[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<"check" | "save" | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    if (!found) {
      setBusy("check");
      const r = await detectProtonBridgeAction({ address, password });
      setBusy(null);
      return r.ok ? setFound(r.data.folders) : setErr(r.error);
    }
    setBusy("save");
    const r = await connectProtonBridgeAction({ address, password });
    setBusy(null);
    if (!r.ok) return setErr(r.error);
    onDone("Proton mail is connected through Bridge. The first sync runs in the background.");
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <Steps>
        <li>
          Start the Bridge container next to the dashboard: enable the <span className={code}>proton</span> profile in Coolify, or run{" "}
          <span className={code}>docker compose --profile proton up -d</span>. Needs a paid Proton plan.
        </li>
        <li>
          Open a terminal in the <span className={code}>proton-bridge</span> container, run <span className={code}>bridge-cli</span>, type{" "}
          <span className={code}>login</span> and sign in with your Proton address, password and 2FA code.
        </li>
        <li>
          Type <span className={code}>info</span> and copy the <b>Bridge password</b> it shows (not your Proton password), then <span className={code}>exit</span>.
        </li>
        <li>Paste your address and that password here. Server and ports are filled in for you.</li>
      </Steps>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Proton address">
          <input type="email" required value={address} onChange={(e) => (setAddress(e.target.value), setFound(null))} className={fieldClass} autoComplete="off" spellCheck={false} name="proton-address" />
        </Field>
        <Field label="Bridge password">
          <input type="password" required value={password} onChange={(e) => (setPassword(e.target.value), setFound(null))} className={fieldClass} autoComplete="off" name="bridge-password" />
        </Field>
      </div>
      {err && <ErrorNote>{err}</ErrorNote>}
      {found && <Found folders={found} />}
      <div className="flex justify-end gap-2">
        <PillButton type="button" variant="ghost" onClick={onClose}>
          Cancel
        </PillButton>
        <PillButton type="submit" variant="primary" disabled={!!busy}>
          {busy === "check" ? "Checking…" : busy === "save" ? "Connecting…" : found ? "Connect Proton mail" : "Check"}
        </PillButton>
      </div>
    </form>
  );
}
