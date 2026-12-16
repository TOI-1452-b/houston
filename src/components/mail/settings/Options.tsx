"use client";
import { useState } from "react";
import { saveMailSettings } from "@/app/(app)/mail/actions";
import type { MailSettings } from "@/server/mail/settings";
import { PERSONAL_PART_LABELS } from "@/server/mail/rules";
import { cn } from "@/lib/cn";
import { toast } from "../events";
import { Check, fld, SettingsCard, Switch } from "./controls";

type DeepPartial<T> = { [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K] };

function useSettings(initial: MailSettings) {
  const [s, setS] = useState(initial);
  const save = async (patch: DeepPartial<MailSettings>, next: MailSettings) => {
    const prev = s;
    setS(next);
    const r = await saveMailSettings(patch);
    if (!r.ok) {
      setS(prev);
      toast({ text: r.error, error: true });
    }
  };
  return [s, save] as const;
}

export function PersonalSection({ settings }: { settings: MailSettings }) {
  const [s, save] = useSettings(settings);
  const pf = s.personalFilter;
  const parts = Object.keys(PERSONAL_PART_LABELS) as (keyof typeof PERSONAL_PART_LABELS)[];
  return (
    <SettingsCard id="personal" label="Personal filter">
      <div className="flex items-center gap-3.5">
        <span className="flex flex-1 flex-col">
          <span className="text-[15px] font-medium">Only show mail addressed to me personally</span>
          <span className="text-muted text-[13px]">Applies to the inbox, the chat view and the overview tile. Everything else stays in &quot;Everything&quot;.</span>
        </span>
        <Switch checked={pf.enabled} label="Only personal mail" onChange={(v) => void save({ personalFilter: { enabled: v } }, { ...s, personalFilter: { ...pf, enabled: v } })} />
      </div>
      <div className="flex flex-wrap gap-1.5" aria-label="What counts as personal">
        {parts.map((k) => (
          <button
            key={k}
            type="button"
            aria-pressed={pf[k]}
            disabled={!pf.enabled}
            onClick={() => void save({ personalFilter: { [k]: !pf[k] } }, { ...s, personalFilter: { ...pf, [k]: !pf[k] } })}
            className={cn(
              "rounded-chip h-7 cursor-pointer border px-2 text-[12px] font-medium transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-50",
              pf[k] ? "bg-accent-soft border-accent/50 text-text" : "text-faint border-border bg-card line-through hover:border-border-strong",
            )}
            title={pf[k] ? "Click to switch this part off" : "Click to switch this part on"}
          >
            {PERSONAL_PART_LABELS[k]}
          </button>
        ))}
      </div>
    </SettingsCard>
  );
}

export function ViewSection({ settings }: { settings: MailSettings }) {
  const [s, save] = useSettings(settings);
  const chat = s.chat;
  const opts: [keyof MailSettings["chat"], string][] = [
    ["mergeThreads", "Merge all threads with a person into one chat"],
    ["hideQuotes", "Hide quotes and signatures"],
    ["summary", "✦ \"Where you stand\" summary on long chats"],
    ["suggestReplies", "✦ Suggested short replies"],
    ["markReadOnOpen", "Mark mail read when the chat opens"],
  ];
  return (
    <SettingsCard id="view" label="Sorting and chat view">
      <span className="tile-title">Sorting &amp; chat view</span>
      <div className="flex flex-wrap gap-3.5">
        <label className="flex flex-[1_1_200px] flex-col gap-1.5">
          <span className="lbl">Default sort</span>
          <select className={fld} value={s.defaultSort} onChange={(e) => void save({ defaultSort: e.target.value as MailSettings["defaultSort"] }, { ...s, defaultSort: e.target.value as MailSettings["defaultSort"] })}>
            <option value="newest">Newest first</option>
            <option value="oldest_unanswered">Oldest unanswered</option>
            <option value="importance">Importance (AI)</option>
            <option value="sender">Sender A–Z</option>
          </select>
        </label>
        <label className="flex flex-[1_1_200px] flex-col gap-1.5">
          <span className="lbl">Open mail in</span>
          <select className={fld} value={s.defaultView} onChange={(e) => void save({ defaultView: e.target.value as MailSettings["defaultView"] }, { ...s, defaultView: e.target.value as MailSettings["defaultView"] })}>
            <option value="chat">Chat view</option>
            <option value="list">List view</option>
          </select>
        </label>
      </div>
      {opts.map(([k, label]) => (
        <Check key={k} checked={chat[k]} onChange={(v) => void save({ chat: { [k]: v } }, { ...s, chat: { ...chat, [k]: v } })}>
          {label}
        </Check>
      ))}
    </SettingsCard>
  );
}

export function SendingSection({ settings }: { settings: MailSettings }) {
  const [s, save] = useSettings(settings);
  const snd = s.sending;
  const opts: [keyof MailSettings["sending"], string][] = [
    ["replyFromReceiving", "Reply from the account the mail came to"],
    ["undoSend", "Undo send (10 seconds)"],
    ["sendLater", "Send later"],
    ["confirmManyRecipients", "Confirm before sending to more than 10 people"],
    ["warnExternalFromWork", "Warn before sending to external domains from the work account"],
  ];
  return (
    <SettingsCard id="sending" label="Sending">
      <span className="tile-title">Sending</span>
      {opts.map(([k, label]) => (
        <Check key={k} checked={snd[k]} onChange={(v) => void save({ sending: { [k]: v } }, { ...s, sending: { ...snd, [k]: v } })}>
          {label}
        </Check>
      ))}
      <div className="flex flex-wrap gap-3.5">
        <label className="flex flex-[1_1_200px] flex-col gap-1.5">
          <span className="lbl">First sync</span>
          <select className={fld} value={s.sync.firstSyncDays} onChange={(e) => void save({ sync: { firstSyncDays: Number(e.target.value) } }, { ...s, sync: { ...s.sync, firstSyncDays: Number(e.target.value) } })}>
            {[30, 90, 180, 365, 730, 1825].map((d) => (
              <option key={d} value={d}>
                {d === 365 ? "Last 12 months" : d === 730 ? "Last 2 years" : d === 1825 ? "Last 5 years" : `Last ${d} days`}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-[1_1_200px] flex-col gap-1.5">
          <span className="lbl">Store attachments up to</span>
          <select className={fld} value={s.sync.maxAttachmentMb} onChange={(e) => void save({ sync: { maxAttachmentMb: Number(e.target.value) } }, { ...s, sync: { ...s.sync, maxAttachmentMb: Number(e.target.value) } })}>
            {[10, 25, 50, 100].map((d) => (
              <option key={d} value={d}>
                {d} MB
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className="text-faint m-0 text-[12px]">
        How far back a new mailbox imports, newest mail first. Raising it later imports the older Gmail mail in the background.
      </p>
    </SettingsCard>
  );
}
