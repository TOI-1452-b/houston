"use client";
import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { Channel, ChannelChoice, ChannelError, ChannelStatus, NotifyPrefs } from "@/server/notify/prefs";
import {
  linkTelegramAction,
  saveMailRecipientAction,
  savePrefsAction,
  saveTelegramTokenAction,
  saveWhatsAppAction,
  sendTestAction,
  telegramLinkStatus,
  unlinkTelegramAction,
} from "@/server/notify/actions";
import { fieldClass } from "@/components/ui/primitives";
import { Toggle } from "@/components/ui/controls";
import { cn } from "@/lib/cn";
import { useSectionSave } from "@/components/settings/save-context";
import { InfoTip } from "./InfoTip";

type Props = {
  prefs: NotifyPrefs;
  types: readonly { id: string; label: string }[];
  status: Record<Channel, ChannelStatus>;
  errors: ChannelError[];
  phone: string;
  hasApiKey: boolean;
  hasBotToken: boolean;
  botUsername: string | null;
  chatLabel: string | null;
  mailTo: string;
  timeZone: string;
};

const COLS: { id: ChannelChoice; label: string }[] = [
  { id: "mail", label: "Email" },
  { id: "whatsapp", label: "WhatsApp" },
  { id: "telegram", label: "Telegram" },
  { id: "off", label: "Off" },
];
const btn =
  "bg-chip hover:bg-[#2A2A28] text-text cursor-pointer rounded-full px-3.5 py-2 text-[13px] whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed";
const LABEL: Record<Channel, string> = { mail: "Email", whatsapp: "WhatsApp", telegram: "Telegram" };

export function NotificationsForm(p: Props) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ text: string; error?: boolean } | null>(null);
  const [phone, setPhone] = useState(p.phone);
  const [apiKey, setApiKey] = useState("");
  const [token, setToken] = useState("");
  const [mailTo, setMailTo] = useState(p.mailTo);
  const [link, setLink] = useState<{ command: string; deepLink: string | null } | null>(null);
  const [prefs, setPrefs] = useState(p.prefs);

  const act = (
    fn: () => Promise<{ ok: boolean; error?: string; data?: unknown }>,
    okText?: string,
    after?: (d: unknown) => void,
  ) =>
    start(async () => {
      const r = await fn();
      if (!r.ok) setMsg({ text: r.error ?? "Failed", error: true });
      else {
        if (okText) setMsg({ text: okText });
        after?.(r.data);
        router.refresh();
      }
    });

  // Poll until the chat is linked (Telegram /start CODE handled by webhook or worker).
  useEffect(() => {
    if (!link) return;
    const t = setInterval(async () => {
      const s = await telegramLinkStatus();
      if (s.linked) {
        setLink(null);
        setMsg({ text: `Telegram linked: ${s.label}` });
        router.refresh();
      }
    }, 2500);
    return () => clearInterval(t);
  }, [link, router]);

  // Text fields (number, keys, token, recipient, times) are drafts saved by the page-level
  // "Save changes" pill (VITA-113). Switches, the matrix and the checkbox apply at once.
  const [times, setTimes] = useState({
    digestTime: p.prefs.digestTime,
    leadMinutes: p.prefs.leadMinutes,
    quietStart: p.prefs.quietStart,
    quietEnd: p.prefs.quietEnd,
  });
  const timesDirty = (Object.keys(times) as (keyof typeof times)[]).some((k) => times[k] !== prefs[k]);
  const waDirty = phone !== p.phone || apiKey.trim() !== "";
  const dirty = waDirty || token.trim() !== "" || mailTo !== p.mailTo || timesDirty;
  useSectionSave("notifications", dirty, async () => {
    const steps: [boolean, () => Promise<{ ok: boolean; error?: string }>, () => void][] = [
      [waDirty, () => saveWhatsAppAction(phone, apiKey), () => setApiKey("")],
      [token.trim() !== "", () => saveTelegramTokenAction(token), () => setToken("")],
      [mailTo !== p.mailTo, () => saveMailRecipientAction(mailTo), () => {}],
      [timesDirty, () => savePrefsAction(times), () => setPrefs((s) => ({ ...s, ...times }))],
    ];
    for (const [needed, run, after] of steps) {
      if (!needed) continue;
      const r = await run();
      if (!r.ok) {
        setMsg({ text: r.error ?? "Failed", error: true });
        return r.error ?? "Saving notifications failed";
      }
      after();
    }
    setMsg(null);
    router.refresh();
  });

  const savePrefs = (patch: Partial<NotifyPrefs>) => {
    setPrefs((s) => ({
      ...s,
      ...patch,
      matrix: { ...s.matrix, ...(patch.matrix ?? {}) },
      enabled: { ...s.enabled, ...(patch.enabled ?? {}) },
    }));
    act(() => savePrefsAction(patch), "Saved");
  };

  const testBtn = (c: Channel) => (
    <button
      type="button"
      className={btn}
      disabled={pending || !p.status[c].ready}
      title={p.status[c].ready ? undefined : p.status[c].detail}
      onClick={() => act(() => sendTestAction(c), `Test sent via ${LABEL[c]}`)}
    >
      Send test
    </button>
  );

  // A channel switch can only be on when the channel is set up (ux-rules 4.5); the setup fields
  // are right below it, so it says what is missing instead of linking away.
  const channelToggle = (c: Channel, name: string, missing: string) => {
    const s = p.status[c];
    return (
      <Toggle
        label={name}
        description={s.ready ? "Ready" : s.configured ? "Turned off: nothing is sent here" : missing}
        checked={prefs.enabled[c] && s.configured}
        disabled={!s.configured}
        onChange={(v) => savePrefs({ enabled: { ...prefs.enabled, [c]: v } })}
      />
    );
  };

  return (
    <div className="flex flex-col gap-6">
      {msg && (
        <div
          role={msg.error ? "alert" : "status"}
          className={cn(
            "rounded-xl px-3 py-2 text-sm",
            msg.error ? "text-accent bg-[rgba(240,138,110,.1)]" : "bg-inner text-text-soft",
          )}
        >
          {msg.text}
        </div>
      )}
      {p.errors.length > 0 && (
        <div className="flex flex-col gap-1 rounded-xl bg-[rgba(240,138,110,.08)] px-3 py-2 text-[13px]">
          {p.errors.map((e) => (
            <span key={e.channel} className="text-accent">
              {LABEL[e.channel]} failed{" "}
              {new Date(e.at).toLocaleString("en-GB", {
                timeZone: p.timeZone,
                dateStyle: "medium",
                timeStyle: "short",
              })}
              : {e.message}
              {e.channel !== "mail" ? ", sent by email instead" : ""}
            </span>
          ))}
        </div>
      )}

      {/* WhatsApp via CallMeBot */}
      <div id="notifications-channels" className="flex flex-col gap-3">
        {channelToggle("whatsapp", "WhatsApp", "Add your number and CallMeBot key below to turn it on")}
        <div className="flex flex-wrap items-end gap-4">
          <label className="flex flex-[1_1_200px] flex-col gap-1.5">
            <span className="lbl">WhatsApp number</span>
            <input
              className={fieldClass}
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+49 151 2345678"
              inputMode="tel"
              autoComplete="tel"
            />
          </label>
          <div className="flex flex-[2_1_320px] flex-col gap-1.5">
            <label htmlFor="cmb" className="lbl">
              CallMeBot API key
            </label>
            <div className="flex items-center gap-2">
              <input
                id="cmb"
                type="password"
                className={cn(fieldClass, "flex-1")}
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder={p.hasApiKey ? "•••••• (saved)" : "paste key"}
                autoComplete="off"
              />
              <InfoTip label="How to get a CallMeBot API key" title="Get your free CallMeBot key">
                <span>1. Add the CallMeBot WhatsApp number to your contacts (current number is in the guide).</span>
                <span>2. Send it: &ldquo;I allow callmebot to send me messages&rdquo;.</span>
                <span>3. Paste the API key from its reply here.</span>
                <a
                  href="https://www.callmebot.com/blog/free-api-whatsapp-messages/"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-text mt-1"
                >
                  Setup guide
                </a>
              </InfoTip>
              {testBtn("whatsapp")}
            </div>
            <span className="text-muted text-xs">Free for personal use. Messages pass through CallMeBot.</span>
          </div>
        </div>
      </div>

      {/* Telegram */}
      <div className="border-border flex flex-col gap-3 border-t pt-5">
        {channelToggle(
          "telegram",
          "Telegram",
          p.hasBotToken
            ? "Link your chat below to turn it on"
            : "Add a bot token and link your chat below to turn it on",
        )}
        <div className="flex flex-wrap items-end gap-4">
          <div className="flex flex-[2_1_320px] flex-col gap-1.5">
            <label htmlFor="tgb" className="lbl">
              Telegram bot token
            </label>
            <div className="flex items-center gap-2">
              <input
                id="tgb"
                type="password"
                className={cn(fieldClass, "flex-1")}
                value={token}
                onChange={(e) => setToken(e.target.value)}
                placeholder={
                  p.hasBotToken ? `•••••• (saved${p.botUsername ? ` · @${p.botUsername}` : ""})` : "123456:ABC…"
                }
                autoComplete="off"
              />
              <InfoTip label="How to create a Telegram bot" title="Create your own Telegram bot">
                <span>1. In Telegram, message @BotFather and send /newbot.</span>
                <span>2. Pick a name, then paste the token here.</span>
                <span>3. Press &ldquo;Link chat&rdquo; and send /start with the code to your bot.</span>
                <a
                  href="https://core.telegram.org/bots/tutorial"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-text mt-1"
                >
                  Bot tutorial
                </a>
              </InfoTip>
              {testBtn("telegram")}
            </div>
            <span className="text-muted text-xs">Free. Reply buttons: Done, Snooze, Tomorrow.</span>
          </div>
          <div className="flex flex-[1_1_220px] flex-col gap-1.5">
            <span className="lbl">Telegram chat</span>
            <span className="flex items-center gap-2">
              <span className={cn(fieldClass, "flex-1 truncate", !p.chatLabel && "text-muted")}>
                {p.chatLabel ? `${p.chatLabel} (linked)` : "Not linked"}
              </span>
              {p.chatLabel ? (
                <button
                  type="button"
                  className={btn}
                  disabled={pending}
                  onClick={() => act(() => unlinkTelegramAction(), "Chat unlinked")}
                >
                  Unlink
                </button>
              ) : (
                <button
                  type="button"
                  className={btn}
                  disabled={pending || !p.hasBotToken}
                  title={p.hasBotToken ? undefined : "Save a bot token first"}
                  onClick={() =>
                    act(
                      () => linkTelegramAction(),
                      undefined,
                      (d) => setLink(d as { command: string; deepLink: string | null }),
                    )
                  }
                >
                  Link chat
                </button>
              )}
            </span>
          </div>
        </div>
        {link && (
          <div className="bg-inner flex flex-wrap items-center gap-3 rounded-xl px-4 py-3 text-[13px]" role="status">
            <span>Send this to your bot within 15 minutes:</span>
            <code className="bg-ground rounded-lg px-2 py-1 font-mono text-sm">{link.command}</code>
            {link.deepLink && (
              <a href={link.deepLink} target="_blank" rel="noopener noreferrer" className="text-text">
                Open in Telegram
              </a>
            )}
            <span className="text-muted ml-auto text-xs">waiting for /start…</span>
          </div>
        )}
      </div>

      {/* Mail */}
      <div className="border-border flex flex-col gap-3 border-t pt-5">
        {channelToggle("mail", "Email", "Set up sending in Settings › Email & API keys and add a recipient below")}
        <div className="flex flex-wrap items-end gap-4">
          <label className="flex flex-[2_1_320px] flex-col gap-1.5">
            <span className="lbl">Send to</span>
            <span className="flex items-center gap-2">
              <input
                className={cn(fieldClass, "flex-1")}
                type="email"
                value={mailTo}
                onChange={(e) => setMailTo(e.target.value)}
                placeholder="you@example.com"
              />
              {testBtn("mail")}
            </span>
            <span className="text-muted text-xs">
              Uses the SMTP setup from Settings › Email and API keys.
              {p.status.mail.ready ? ` Sending to ${p.status.mail.detail}.` : ""}
            </span>
          </label>
        </div>
      </div>

      {/* Matrix */}
      <div id="notifications-matrix" className="border-border overflow-x-auto border-t pt-5">
        <table className="w-full min-w-[460px] border-collapse text-sm">
          <thead>
            <tr>
              <th className="lbl pb-2 text-left font-normal">Notify me about</th>
              {COLS.map((c) => (
                <th key={c.id} className="lbl w-[90px] pb-2 text-center font-normal">
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {p.types.map((t) => (
              <tr key={t.id} className="border-border border-t">
                <td className="py-2.5">{t.label}</td>
                {COLS.map((c) => {
                  const on = prefs.matrix[t.id as keyof NotifyPrefs["matrix"]] === c.id;
                  const unavailable = c.id !== "off" && !p.status[c.id as Channel].ready;
                  // Not-ready channels can't be picked; one that is already picked stays visible so the
                  // row says the truth, with a tooltip on what happens instead.
                  return (
                    <td key={c.id} className="text-center">
                      <button
                        type="button"
                        role="radio"
                        aria-checked={on}
                        aria-label={`${t.label}: ${c.label}`}
                        title={
                          unavailable
                            ? on
                              ? `${c.label} isn't ready, so this goes by email if possible`
                              : `Set up ${c.label} first`
                            : undefined
                        }
                        disabled={unavailable && !on}
                        onClick={() => savePrefs({ matrix: { ...prefs.matrix, [t.id]: c.id } })}
                        className="grid h-8 w-full cursor-pointer place-items-center disabled:cursor-not-allowed"
                      >
                        <span
                          className={cn(
                            "grid h-4 w-4 place-items-center rounded-full border",
                            on ? "border-text" : "border-border-strong",
                            unavailable && !on && "opacity-40",
                          )}
                        >
                          {on && <span className={cn("h-2 w-2 rounded-full", unavailable ? "bg-accent" : "bg-text")} />}
                        </span>
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Timing */}
      <PrefsTiming
        v={times}
        setV={setTimes}
        shortContent={prefs.shortContent}
        onSave={savePrefs}
        timeZone={p.timeZone}
      />
    </div>
  );
}

type Times = Pick<NotifyPrefs, "digestTime" | "leadMinutes" | "quietStart" | "quietEnd">;

function PrefsTiming({
  v,
  setV,
  shortContent,
  onSave,
  timeZone,
}: {
  v: Times;
  setV: (v: Times) => void;
  shortContent: boolean;
  onSave: (p: Partial<NotifyPrefs>) => void;
  timeZone: string;
}) {
  return (
    <div id="notifications-timing" className="border-border flex flex-col gap-3 border-t pt-5">
      <div className="flex flex-wrap items-end gap-4">
        <label className="flex flex-[1_1_120px] flex-col gap-1.5">
          <span className="lbl">Morning digest</span>
          <input
            type="time"
            className={fieldClass}
            value={v.digestTime}
            onChange={(e) => setV({ ...v, digestTime: e.target.value })}
          />
        </label>
        <label className="flex flex-[1_1_120px] flex-col gap-1.5">
          <span className="lbl">Due soon, minutes before</span>
          <input
            type="number"
            min={1}
            max={1440}
            className={fieldClass}
            value={v.leadMinutes}
            onChange={(e) => setV({ ...v, leadMinutes: Number(e.target.value) || 60 })}
          />
        </label>
        <div className="flex flex-[1_1_220px] flex-col gap-1.5">
          <span className="lbl">Quiet hours</span>
          <span className="flex items-center gap-2">
            <input
              aria-label="Quiet hours start"
              type="time"
              className={fieldClass}
              value={v.quietStart}
              onChange={(e) => setV({ ...v, quietStart: e.target.value })}
            />
            <span className="text-muted">–</span>
            <input
              aria-label="Quiet hours end"
              type="time"
              className={fieldClass}
              value={v.quietEnd}
              onChange={(e) => setV({ ...v, quietEnd: e.target.value })}
            />
          </span>
        </div>
      </div>
      <span className="text-muted text-xs">
        Times are in your time zone ({timeZone}). During quiet hours nothing is sent; reminders are held until they end,
        task alerts move to the next digest.
      </span>
      <Toggle
        label="Short messages on WhatsApp and Telegram"
        description={<>No titles, just e.g. &ldquo;3 tasks due today&rdquo; and a link.</>}
        checked={shortContent}
        onChange={(v) => onSave({ shortContent: v })}
      />
    </div>
  );
}
