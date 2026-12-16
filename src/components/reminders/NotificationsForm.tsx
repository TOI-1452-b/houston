"use client";
import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type {
  Channel,
  ChannelChoice,
  ChannelError,
  ChannelStatus,
  NotifyPrefs,
  NotifyType,
} from "@/server/notify/prefs";
import type { DigestMessage } from "@/server/notify/digest";
import {
  linkTelegramAction,
  saveMailRecipientAction,
  savePrefsAction,
  saveTelegramTokenAction,
  saveWhatsAppAction,
  sendSampleAction,
  sendTestAction,
  telegramLinkStatus,
  unlinkTelegramAction,
} from "@/server/notify/actions";
import { Chip, fieldClass, PillButton } from "@/components/ui/primitives";
import { Toggle } from "@/components/ui/controls";
import { SettingsBlock } from "@/components/settings/rows";
import { SettingsLink } from "@/components/settings/SettingsLink";
import { cn } from "@/lib/cn";
import { useSectionSave } from "@/components/settings/save-context";
import { InfoTip } from "./InfoTip";
import { ChannelPicker, type PickerOption } from "./ChannelPicker";

type Props = {
  prefs: NotifyPrefs;
  types: readonly { id: NotifyType; label: string }[];
  status: Record<Channel, ChannelStatus>;
  errors: ChannelError[];
  phone: string;
  hasApiKey: boolean;
  hasBotToken: boolean;
  botUsername: string | null;
  chatLabel: string | null;
  mailTo: string;
  smtpReady: boolean;
  timeZone: string;
  /** Settings › News "Notify" mode: push_90 | digest | off. */
  newsMode: string;
  /** The digest that would go out today (null = nothing on, none sent). */
  digestPreview: DigestMessage | null;
};

const LABEL: Record<Channel, string> = { mail: "Email", whatsapp: "WhatsApp", telegram: "Telegram" };
const ORDER: Channel[] = ["mail", "telegram", "whatsapp"];
const btn =
  "bg-chip hover:bg-chip-hover text-text inline-flex h-8 cursor-pointer items-center rounded-full px-3.5 text-[12px] font-medium whitespace-nowrap transition-[background-color,transform] duration-150 active:translate-y-px disabled:opacity-50 disabled:cursor-not-allowed";

type RowMsg = { text: string; error?: boolean };

export function NotificationsForm(p: Props) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<RowMsg | null>(null);
  const [rowMsg, setRowMsg] = useState<Partial<Record<string, RowMsg>>>({});
  const [phone, setPhone] = useState(p.phone);
  const [apiKey, setApiKey] = useState("");
  const [token, setToken] = useState("");
  const [mailTo, setMailTo] = useState(p.mailTo);
  const [link, setLink] = useState<{ command: string; deepLink: string | null } | null>(null);
  const [prefs, setPrefs] = useState(p.prefs);

  // Results show next to the button that caused them (`where`), or at the top.
  const act = (
    fn: () => Promise<{ ok: boolean; error?: string; data?: unknown }>,
    okText?: string,
    after?: (d: unknown) => void,
    where?: string,
  ) =>
    start(async () => {
      const r = await fn();
      const out = !r.ok ? { text: r.error ?? "Failed", error: true } : okText ? { text: okText } : null;
      if (where) setRowMsg((m) => ({ ...m, [where]: out ?? undefined }));
      else if (out) setMsg(out);
      if (r.ok) {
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
        setRowMsg((m) => ({ ...m, telegram: { text: `Linked: ${s.label}` } }));
        router.refresh();
      }
    }, 2500);
    return () => clearInterval(t);
  }, [link, router]);

  // Text fields (number, keys, token, recipient, times) are drafts saved by the page-level
  // "Save changes" pill (VITA-113). Pickers and switches apply at once.
  const [times, setTimes] = useState({
    digestTime: p.prefs.digestTime,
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

  const savePrefs = (patch: Partial<NotifyPrefs>, where?: string) => {
    setPrefs((s) => ({
      ...s,
      ...patch,
      matrix: { ...s.matrix, ...(patch.matrix ?? {}) },
      enabled: { ...s.enabled, ...(patch.enabled ?? {}) },
    }));
    act(() => savePrefsAction(patch), undefined, undefined, where);
  };

  const ready = ORDER.filter((c) => p.status[c].ready);
  const notReady = ORDER.filter((c) => !p.status[c].ready);

  const pickerOptions = (cur: ChannelChoice): PickerOption<ChannelChoice>[] => {
    const shown = ORDER.filter((c) => p.status[c].ready || c === cur);
    return [
      ...shown.map((c) => {
        const broken = !p.status[c].ready;
        return {
          value: c as ChannelChoice,
          label: LABEL[c],
          broken,
          title: broken
            ? `${LABEL[c]} can't send right now. ${p.status.mail.ready && c !== "mail" ? "These go by email instead." : "Nothing is sent."}`
            : undefined,
        };
      }),
      { value: "off", label: "Off" },
    ];
  };

  const describe = (t: NotifyType, choice: ChannelChoice): React.ReactNode => {
    if (t === "reminder")
      return choice === "off"
        ? "Off: new reminders only show on the page, and reminders on tasks and milestones aren't sent."
        : "Default for new reminders (each reminder can pick its own), and reminders set on tasks and milestones.";
    if (t === "urgent_news") {
      if (choice === "off") return "Off: urgent news is never sent.";
      const when =
        p.newsMode === "push_90"
          ? "Each new urgent item scoring 90 or more, as it comes in."
          : p.newsMode === "digest"
            ? "One list a day at the digest time with that day\u2019s urgent items."
            : "Nothing right now: News settings are set to never notify.";
      return (
        <>
          {when}{" "}
          <SettingsLink to="news.ai" className="text-text-soft hover:text-text underline underline-offset-2">
            Change when
          </SettingsLink>
        </>
      );
    }
    return choice === "off"
      ? "Off: no morning message."
      : "One short line about today's events, tasks and reminders. Skipped on days with nothing on.";
  };

  const sample = (t: NotifyType) => {
    const c = prefs.matrix[t];
    if (c === "off") return null;
    const can = p.status[c].ready;
    if (!can) return null;
    return (
      <PillButton
        type="button"
        size="sm"
        variant="soft"
        disabled={pending}
        title={`Sends an example by ${LABEL[c]}`}
        onClick={() => act(() => sendSampleAction(t), `Test sent by ${LABEL[c]}`, undefined, t)}
      >
        Send test
      </PillButton>
    );
  };

  const statusChip = (c: Channel) => {
    const s = p.status[c];
    if (s.ready)
      return (
        <Chip tone="ok" dot>
          Ready
        </Chip>
      );
    if (s.configured) return <Chip tone="muted">Off</Chip>;
    return <Chip tone="muted">Not set up</Chip>;
  };

  const testBtn = (c: Channel) => (
    <button
      type="button"
      className={btn}
      disabled={pending || !p.status[c].ready}
      title={p.status[c].ready ? undefined : p.status[c].detail}
      onClick={() => act(() => sendTestAction(c), `Test sent by ${LABEL[c]}`, undefined, c)}
    >
      Send test
    </button>
  );

  // A channel's switch can only be on when it is set up (ux-rules 4.5); the fields are right below.
  const channelHead = (c: Channel, missing: string) => {
    const s = p.status[c];
    return (
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="flex items-center gap-2.5">
            <h5 className="m-0 text-[14px] font-medium">{LABEL[c]}</h5>
            {statusChip(c)}
          </span>
          <span className="text-muted text-[12.5px] leading-snug">
            {s.ready ? s.detail : s.configured ? "Turned off: nothing is sent here." : missing}
          </span>
        </div>
        <Toggle
          label={`Use ${LABEL[c]}`}
          hideLabel
          checked={prefs.enabled[c] && s.configured}
          disabled={!s.configured}
          onChange={(v) => savePrefs({ enabled: { ...prefs.enabled, [c]: v } }, c)}
        />
      </div>
    );
  };

  const inline = (key: string) => {
    const m = rowMsg[key];
    return (
      <span role={m?.error ? "alert" : "status"} className={cn("text-[12.5px]", m?.error ? "text-bad" : "text-ok")}>
        {m?.text}
      </span>
    );
  };

  return (
    <div className="flex flex-col gap-8">
      {msg && (
        <div
          role={msg.error ? "alert" : "status"}
          className={cn(
            "rounded-inner px-3 py-2 text-sm",
            msg.error ? "text-bad bg-bad-soft" : "bg-inner text-text-soft",
          )}
        >
          {msg.text}
        </div>
      )}
      {p.errors.length > 0 && (
        <div className="bg-bad-soft rounded-inner flex flex-col gap-1 px-3 py-2 text-[13px]">
          {p.errors.map((e) => (
            <span key={e.channel} className="text-bad">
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

      {/* What to send where: one row per type, one channel each. */}
      <SettingsBlock
        id="notifications-matrix"
        title="What to send where"
        description="Pick one channel for each, or turn it off."
      >
        <div className="border-border bg-card rounded-card flex flex-col border">
          {p.types.map((t) => {
            const choice = prefs.matrix[t.id];
            const broken = choice !== "off" && !p.status[choice].ready;
            return (
              <div
                key={t.id}
                id={t.id === "digest" ? "notifications-digest" : undefined}
                className="border-line flex flex-col gap-3 border-t px-4 py-4 first:border-t-0 sm:px-5"
              >
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-6">
                  <div className="flex min-w-0 flex-col gap-1">
                    <span className="text-[14px] font-medium">{t.label}</span>
                    <span className="text-muted text-[13px] leading-snug text-pretty">{describe(t.id, choice)}</span>
                  </div>
                  <ChannelPicker
                    label={`Channel for ${t.label.toLowerCase()}`}
                    options={pickerOptions(choice)}
                    value={choice}
                    onChange={(v) => v !== choice && savePrefs({ matrix: { ...prefs.matrix, [t.id]: v } }, t.id)}
                  />
                </div>

                {t.id === "digest" && choice !== "off" && (
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                    <label className="flex shrink-0 items-center gap-2 text-[13px]">
                      <span className="text-muted whitespace-nowrap">Send at</span>
                      <span className="w-[124px] shrink-0">
                        <input
                          type="time"
                          className={cn(fieldClass, "py-1.5")}
                          value={times.digestTime}
                          onChange={(e) => setTimes({ ...times, digestTime: e.target.value })}
                        />
                      </span>
                    </label>
                    <span className="text-muted min-w-0 text-[13px]">
                      {p.digestPreview ? (
                        <>
                          Today it says <q className="text-text-soft">{p.digestPreview.title}</q>
                          {p.digestPreview.body ? (
                            <span className="text-muted">, {p.digestPreview.body.replace(/^F/, "f")}</span>
                          ) : null}
                        </>
                      ) : (
                        "Nothing on today, so none would go out."
                      )}
                    </span>
                  </div>
                )}

                {(broken || rowMsg[t.id] || choice !== "off") && (
                  <div className="flex flex-wrap items-center gap-3">
                    {sample(t.id)}
                    {broken && !rowMsg[t.id] && (
                      <span className="text-accent-text text-[12.5px]">
                        {LABEL[choice as Channel]} isn&apos;t set up, so{" "}
                        {p.status.mail.ready && choice !== "mail" ? "these go by email" : "nothing is sent"}.
                      </span>
                    )}
                    {inline(t.id)}
                  </div>
                )}
              </div>
            );
          })}
        </div>
        {notReady.length > 0 && (
          <p className="text-muted m-0 text-[13px]">
            {ready.length === 0
              ? "No channel can send yet. "
              : `${notReady.map((c) => LABEL[c]).join(" and ")} ${notReady.length === 1 ? "isn't" : "aren't"} set up, so ${notReady.length === 1 ? "it isn't" : "they aren't"} offered. `}
            <SettingsLink
              to="notifications.channels"
              className="text-text-soft hover:text-text underline underline-offset-2"
            >
              Set up channels
            </SettingsLink>
          </p>
        )}
      </SettingsBlock>

      {/* Channels */}
      <SettingsBlock
        id="notifications-channels"
        title="Channels"
        description="Where messages can go. Only channels that are ready show up above."
      >
        <div className="border-border bg-card rounded-card flex flex-col border">
          {/* Email */}
          <div className="flex flex-col gap-3 px-4 py-4 sm:px-5">
            {channelHead(
              "mail",
              p.smtpReady ? "Add who gets the mail below." : "Needs outgoing email (SMTP) and a recipient.",
            )}
            <div className="flex flex-col gap-1.5">
              <label htmlFor="ntf-mail" className="lbl">
                Send to
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  id="ntf-mail"
                  className={cn(fieldClass, "min-w-[200px] flex-1")}
                  type="email"
                  value={mailTo}
                  onChange={(e) => setMailTo(e.target.value)}
                  placeholder="you@example.com"
                  autoComplete="email"
                  spellCheck={false}
                />
                {testBtn("mail")}
              </div>
              <span className="text-muted text-xs">
                {p.smtpReady ? "Sent with your outgoing email setup. " : "Outgoing email isn't set up yet. "}
                <SettingsLink to="email.smtp" className="text-text-soft hover:text-text underline underline-offset-2">
                  {p.smtpReady ? "Email settings" : "Set up outgoing email"}
                </SettingsLink>
              </span>
              {inline("mail")}
            </div>
          </div>

          {/* Telegram */}
          <div className="border-line flex flex-col gap-3 border-t px-4 py-4 sm:px-5">
            {channelHead(
              "telegram",
              p.hasBotToken ? "Link your chat below to use it." : "Needs your own bot token and a linked chat.",
            )}
            <div className="flex flex-wrap items-end gap-4">
              <div className="flex flex-[2_1_280px] flex-col gap-1.5">
                <label htmlFor="tgb" className="lbl">
                  Bot token
                </label>
                <div className="flex items-center gap-2">
                  <input
                    id="tgb"
                    type="password"
                    className={cn(fieldClass, "flex-1")}
                    value={token}
                    onChange={(e) => setToken(e.target.value)}
                    placeholder={
                      p.hasBotToken ? `•••••• (saved${p.botUsername ? `, @${p.botUsername}` : ""})` : "123456:ABC…"
                    }
                    autoComplete="off"
                    spellCheck={false}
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
                </div>
              </div>
              <div className="flex flex-[1_1_220px] flex-col gap-1.5">
                <span className="lbl">Chat</span>
                <span className="flex items-center gap-2">
                  <span className={cn(fieldClass, "flex-1 truncate", !p.chatLabel && "text-muted")}>
                    {p.chatLabel ? `${p.chatLabel} (linked)` : "Not linked"}
                  </span>
                  {p.chatLabel ? (
                    <button
                      type="button"
                      className={btn}
                      disabled={pending}
                      onClick={() => act(() => unlinkTelegramAction(), "Chat unlinked", undefined, "telegram")}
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
                          "telegram",
                        )
                      }
                    >
                      Link chat
                    </button>
                  )}
                  {testBtn("telegram")}
                </span>
              </div>
            </div>
            {link && (
              <div
                className="bg-inner rounded-inner flex flex-wrap items-center gap-3 px-4 py-3 text-[13px]"
                role="status"
              >
                <span>Send this to your bot within 15 minutes:</span>
                <code className="bg-card border-border rounded-chip border px-2 py-1 font-mono text-[13px]">{link.command}</code>
                {link.deepLink && (
                  <a href={link.deepLink} target="_blank" rel="noopener noreferrer" className="text-text">
                    Open in Telegram
                  </a>
                )}
                <span className="text-muted ml-auto text-xs">Waiting for /start…</span>
              </div>
            )}
            <span className="text-muted text-xs">Free. Reminders get Done, Snooze and Tomorrow buttons.</span>
            {inline("telegram")}
          </div>

          {/* WhatsApp via CallMeBot */}
          <div className="border-line flex flex-col gap-3 border-t px-4 py-4 sm:px-5">
            {channelHead("whatsapp", "Needs your number and a free CallMeBot key.")}
            <div className="flex flex-wrap items-end gap-4">
              <div className="flex flex-[1_1_200px] flex-col gap-1.5">
                <label htmlFor="ntf-wa" className="lbl">
                  Number
                </label>
                <input
                  id="ntf-wa"
                  className={fieldClass}
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+49 151 2345678"
                  inputMode="tel"
                  autoComplete="tel"
                />
              </div>
              <div className="flex flex-[2_1_280px] flex-col gap-1.5">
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
                    placeholder={p.hasApiKey ? "•••••• (saved)" : "Paste key…"}
                    autoComplete="off"
                    spellCheck={false}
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
              </div>
            </div>
            <span className="text-muted text-xs">
              Free for personal use. Messages pass through CallMeBot, at most 3 a minute.
            </span>
            {inline("whatsapp")}
          </div>
        </div>
      </SettingsBlock>

      {/* Quiet hours */}
      <SettingsBlock
        id="notifications-timing"
        title="Quiet hours"
        description={`Reminders and urgent news wait until quiet hours end. The morning digest still goes out at its time. Times are in ${p.timeZone}.`}
      >
        <div className="flex flex-wrap items-center gap-2">
          <span className="w-[124px] shrink-0">
            <input
              aria-label="Quiet hours start"
              type="time"
              className={fieldClass}
              value={times.quietStart}
              onChange={(e) => setTimes({ ...times, quietStart: e.target.value })}
            />
          </span>
          <span className="text-muted">to</span>
          <span className="w-[124px] shrink-0">
            <input
              aria-label="Quiet hours end"
              type="time"
              className={fieldClass}
              value={times.quietEnd}
              onChange={(e) => setTimes({ ...times, quietEnd: e.target.value })}
            />
          </span>
        </div>
        <Toggle
          label="Short messages on WhatsApp and Telegram"
          description="No titles in the chat, just what kind it is and a link, e.g. “Task reminder”."
          checked={prefs.shortContent}
          onChange={(v) => savePrefs({ shortContent: v })}
        />
      </SettingsBlock>
    </div>
  );
}
