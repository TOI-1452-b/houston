"use client";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  aiDraft,
  aiSuggest,
  aiWhereYouStand,
  markConversationRead,
  mergeContactsAction,
  pinConversation,
  setContactVip,
  splitAddressAction,
} from "@/app/(app)/mail/actions";
import type { MailAddress } from "@/db/schema/mail";
import type { ConversationView } from "@/server/mail/conversations";
import { cn } from "@/lib/cn";
import { Avatar, Pill, selectClass, SoftButton } from "./bits";
import type { ComposeAccount } from "./ComposePanel";
import { toast } from "./events";
import { dayKey, fileSize, shortTime, since } from "./format";
import { replyRecipients, replySubject } from "./reply";
import { sendWithUndo } from "./send-client";

type ChatSettings = { hideQuotes: boolean; summary: boolean; suggestReplies: boolean; markReadOnOpen: boolean };
type Msg = ConversationView["messages"][number];

const NEW_TOPIC = -1;
const MAX_LINES = 12;

/** Right column of the chat view (VITA-129): bubbles, dividers, composer. */
export function ChatView({
  data,
  accounts,
  mine,
  tz,
  undoSeconds,
  chat,
  replyFromReceiving,
  candidates,
  backHref,
  ai,
}: {
  data: ConversationView;
  accounts: ComposeAccount[];
  mine: string[];
  tz: string;
  undoSeconds: number;
  chat: ChatSettings;
  replyFromReceiving: boolean;
  candidates: { id: number; name: string | null; address: string }[];
  backHref: string;
  ai: boolean;
}) {
  const { conv, contacts, threads, messages } = data;
  const mineSet = useMemo(() => new Set(mine.map((m) => m.toLowerCase())), [mine]);
  const person = conv.kind === "person" ? contacts[0] : null;
  const lastMsg = messages[messages.length - 1];
  const latestThread = threads[0]?.id ?? NEW_TOPIC;
  const accountOf = (threadId: number) => {
    const m = [...messages].reverse().find((x) => x.threadId === threadId);
    return m?.accountId ?? accounts[0]?.id ?? 0;
  };

  const [threadId, setThreadId] = useState<number>(latestThread);
  const [from, setFrom] = useState<number>(
    replyFromReceiving && latestThread !== NEW_TOPIC ? accountOf(latestThread) : (accounts[0]?.id ?? 0),
  );
  const [subject, setSubject] = useState("");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [stand, setStand] = useState<string | null>(conv.summary ?? null);
  const [standFailed, setStandFailed] = useState(false);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [menu, setMenu] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);

  // Open at the newest message.
  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [conv.id, messages.length]);

  // Mark read on open (setting).
  useEffect(() => {
    if (chat.markReadOnOpen && messages.some((m) => !m.seen && m.folder === "inbox"))
      void markConversationRead(conv.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conv.id]);

  // ✦ Where you stand (5+ messages; hidden without the Anthropic key).
  useEffect(() => {
    if (!ai || !chat.summary || messages.length < 5) return;
    let alive = true;
    void aiWhereYouStand(conv.id).then((r) => {
      if (!alive) return;
      if (r.ok && r.data) setStand(r.data);
      else setStandFailed(true);
    });
    return () => {
      alive = false;
    };
  }, [conv.id, messages.length, chat.summary, ai]);

  // ✦ Suggested short replies when they wrote last.
  useEffect(() => {
    if (!ai || !chat.suggestReplies || !lastMsg || lastMsg.fromMe) return;
    let alive = true;
    void aiSuggest(conv.id).then((r) => alive && r.ok && r.data && setSuggestions(r.data));
    return () => {
      alive = false;
    };
  }, [conv.id, lastMsg, chat.suggestReplies, ai]);

  const pickThread = (id: number) => {
    setThreadId(id);
    if (replyFromReceiving && id !== NEW_TOPIC) setFrom(accountOf(id));
  };

  const recipients = (): { to: MailAddress[]; cc: MailAddress[]; replyTo: number | null; subject: string } | null => {
    if (threadId === NEW_TOPIC) {
      const to = contacts
        .map((c) => ({ address: c.primaryAddress, ...(c.name ? { name: c.name } : {}) }))
        .filter((a) => !mineSet.has(a.address.toLowerCase()));
      return to.length ? { to, cc: [], replyTo: null, subject: subject.trim() || "(no subject)" } : null;
    }
    const inThread = messages.filter((m) => m.threadId === threadId);
    const target = [...inThread].reverse().find((m) => !m.fromMe) ?? inThread[inThread.length - 1];
    if (!target) return null;
    const r = replyRecipients(
      {
        ...target,
        fromName: target.fromName ?? null,
        text: target.text ?? "",
        to: target.to ?? [],
        cc: target.cc ?? [],
        replyTo: [],
      },
      mineSet,
      conv.kind !== "person",
    );
    return r.to.length ? { ...r, replyTo: target.id, subject: replySubject(target.subject) } : null;
  };

  const send = async () => {
    if (!text.trim()) return;
    const r = recipients();
    if (!r) return toast({ text: "No recipient found for this chat.", error: true });
    setBusy("send");
    const body = text;
    const ok = await sendWithUndo(
      { accountId: from, to: r.to, cc: r.cc, subject: r.subject, text: body, replyToMessageId: r.replyTo },
      { undoSeconds, onUndo: () => setText(body) },
    );
    setBusy(null);
    if (ok) {
      setText("");
      setSubject("");
    }
  };

  const draft = async () => {
    setBusy("draft");
    const r = await aiDraft({
      conversationId: conv.id,
      ...(threadId !== NEW_TOPIC ? { threadId } : {}),
      current: text || undefined,
    });
    setBusy(null);
    if (r.ok && r.data) setText(r.data);
    else if (!r.ok) toast({ text: r.error, error: true });
  };

  const firstName = (person?.name ?? conv.title).split(" ")[0];
  const addresses = contacts.flatMap((c) => c.addresses);
  const accLabels = [...new Set(data.accounts.map((a) => a.label.split(" · ")[0]))];
  const latestThreadForMail = threads[0]?.id;

  return (
    <section
      aria-label={`Chat with ${conv.title}`}
      className="bg-card flex min-h-0 min-w-0 flex-[1_1_560px] flex-col"
    >
      <div className="border-line relative flex items-center gap-3 border-b px-5 py-3.5">
        <Link
          href={backHref}
          className="text-muted hover:text-text hover:bg-chip -ml-1 grid h-9 w-9 rounded-full shrink-0 place-items-center no-underline transition-colors duration-150 md:hidden"
          aria-label="Back to chats"
          title="Back to chats"
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M15 6l-6 6 6 6" />
          </svg>
        </Link>
        <Avatar name={conv.title} color={person?.avatarColor ?? contacts[0]?.avatarColor ?? undefined} size={40} />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate font-medium">
            {conv.title}
            {person?.vip && <span className="rounded-chip bg-accent-soft border-accent/45 text-accent-text ml-2 border px-1.5 py-px align-[1px] text-[11px] font-medium">VIP</span>}
          </span>
          <span
            className="text-muted truncate text-[12px]"
            title={`${conv.kind === "person" ? addresses.join(", ") : `${contacts.length} people`}, via ${accLabels.join(" and ")}`}
          >
            {conv.kind === "person" ? addresses.join(", ") : `${contacts.length} people`}, {threads.length}{" "}
            {threads.length === 1 ? "thread" : "threads"}
          </span>
        </span>
        {data.waitingSince && (
          <span className="rounded-chip bg-accent-soft border-accent/45 text-accent-text hidden shrink-0 border px-2 py-0.5 text-[12px] font-medium sm:inline">
            Waiting on you for {since(data.waitingSince)}
          </span>
        )}
        {latestThreadForMail && (
          <Link
            href={`/mail?thread=${latestThreadForMail}`}
            aria-label="Open as mail"
            title="Open as mail"
            className="bg-chip text-text hover:bg-chip-hover grid h-9 w-9 shrink-0 place-items-center rounded-full text-[13px] font-medium no-underline transition-colors duration-150 sm:flex sm:h-8 sm:w-auto sm:px-3"
          >
            {/* Phones: an icon, so the person's name keeps the room (MAIL-24). */}
            <svg
              width="15"
              height="15"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              className="sm:hidden"
            >
              <rect x="3" y="5" width="18" height="14" rx="2" />
              <path d="M3 7l9 6 9-6" />
            </svg>
            <span className="hidden sm:inline">Open as mail</span>
          </Link>
        )}
        <button
          type="button"
          aria-label="Chat options"
          aria-expanded={menu}
          onClick={() => setMenu((v) => !v)}
          className="bg-chip text-text hover:bg-chip-hover grid h-9 w-9 shrink-0 cursor-pointer rounded-full place-items-center transition-colors duration-150 sm:h-8 sm:w-8"
        >
          ⋯
        </button>
        {menu && (
          <ChatMenu
            onClose={() => setMenu(false)}
            pinned={conv.pinned}
            convId={conv.id}
            person={person ? { id: person.id, vip: person.vip, addresses: person.addresses } : null}
            candidates={candidates}
          />
        )}
      </div>

      <div
        ref={scroller}
        className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto overscroll-contain px-5 py-4"
        tabIndex={0}
        aria-label="Messages"
      >
        {ai && chat.summary && messages.length >= 5 && !standFailed && (
          <div className="bg-inner border-line rounded-inner mb-1 flex flex-col gap-1 border px-4 py-3">
            <span className="lbl text-blue">✦ Where you stand</span>
            <span className="text-text-soft text-[14px] leading-[1.55]">{stand ?? "Reading the conversation…"}</span>
          </div>
        )}
        {messages.map((m, i) => {
          const prev = messages[i - 1];
          const newThread = !prev || prev.threadId !== m.threadId;
          const newDay = !prev || dayKey(prev.date, tz) !== dayKey(m.date, tz);
          const subjectOf = threads.find((t) => t.id === m.threadId)?.subject ?? m.subject;
          return (
            <div key={m.id} className="contents">
              {newThread && threads.length > 1 ? (
                <Divider>
                  {subjectOf.replace(/^\s*(re|aw|fwd?|wg)\s*:\s*/i, "") || "(no subject)"}, {shortTime(m.date, tz)}
                </Divider>
              ) : newDay ? (
                <Divider>{shortTime(m.date, tz).includes(":") ? "Today" : shortTime(m.date, tz)}</Divider>
              ) : null}
              <Bubble
                m={m}
                tz={tz}
                hideQuotes={chat.hideQuotes}
                accounts={data.accounts}
                showName={conv.kind !== "person"}
              />
            </div>
          );
        })}
      </div>

      <div className="border-line flex flex-col gap-2 border-t px-4 pt-3 pb-4">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-muted text-[12px]">Reply in</span>
          <select
            aria-label="Thread"
            className={cn(selectClass, "max-w-[260px]")}
            value={threadId}
            onChange={(e) => pickThread(Number(e.target.value))}
          >
            {threads.map((t) => (
              <option key={t.id} value={t.id}>
                {t.subject || "(no subject)"}
              </option>
            ))}
            <option value={NEW_TOPIC}>New topic…</option>
          </select>
          <span className="text-muted text-[12px]">from</span>
          <select
            aria-label="From account"
            className={selectClass}
            value={from}
            onChange={(e) => setFrom(Number(e.target.value))}
          >
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.address}
              </option>
            ))}
          </select>
        </div>
        {threadId === NEW_TOPIC && (
          <input
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            placeholder="Subject of the new topic"
            aria-label="Subject"
            className="bg-inner text-text placeholder:text-faint hover:border-border-strong focus:border-border-strong focus-visible:border-focus rounded-inner border-border border transition-colors duration-150 focus-visible:outline-none h-9 px-3 text-[14px]"
          />
        )}
        <div className="flex flex-wrap gap-1.5">
          {suggestions.map((s) => (
            <Pill key={s} onClick={() => setText(s)}>
              ✦ {s}
            </Pill>
          ))}
          <Pill onClick={() => void draft()} disabled={!!busy}>
            {busy === "draft" ? "✦ Drafting…" : "✦ Draft a full reply"}
          </Pill>
        </div>
        <div className="flex items-end gap-2">
          <textarea
            rows={1}
            aria-label="Message"
            placeholder={`Message ${firstName}… (sent as a normal email)`}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                void send();
              }
            }}
            className="bg-inner text-text placeholder:text-faint hover:border-border-strong focus:border-border-strong focus-visible:border-focus rounded-inner border-border border transition-colors duration-150 focus-visible:outline-none field-sizing-content max-h-60 min-h-9 flex-1 resize-none px-3 py-2 text-[14px] leading-[1.5]"
          />
          <SoftButton
            onClick={() => void send()}
            disabled={busy === "send" || !text.trim()}
            className="h-9 px-4"
            aria-keyshortcuts="Meta+Enter"
          >
            Send
          </SoftButton>
        </div>
      </div>
    </section>
  );
}

function Divider({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-2 self-center py-1.5">
      <span className="text-muted rounded-chip bg-inner border-line border px-2 py-0.5 text-[12px]">{children}</span>
    </div>
  );
}

function Bubble({
  m,
  tz,
  hideQuotes,
  accounts,
  showName,
}: {
  m: Msg;
  tz: string;
  hideQuotes: boolean;
  accounts: ConversationView["accounts"];
  showName: boolean;
}) {
  const [full, setFull] = useState(false);
  const shown = hideQuotes && !full ? m.body : (m.text ?? "");
  const lines = shown.split("\n");
  const cut = !full && lines.length > MAX_LINES;
  const body = cut ? lines.slice(0, MAX_LINES).join("\n") : shown;
  const acc = accounts.find((a) => a.id === m.accountId);
  const time = new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit" }).format(
    new Date(m.date),
  );
  const meta = [
    acc ? (m.fromMe ? `Sent from ${acc.label.split(" · ")[0]}` : acc.label.split(" · ")[0]) : null,
    m.pending ? "Sending…" : m.sentBy === "claude_mcp" ? "Sent by Claude" : null,
  ].filter(Boolean);
  // One "·" per line (ux-rules 3.3): time + the single most useful fact; hidden quote/signature show as the expand button.
  const metaLine = [time, meta[meta.length - 1]].filter(Boolean).join(", ");
  const attachments = (m.attachments ?? []).filter((a) => !a.inline);
  const canExpand = hideQuotes && (m.hasQuote || m.hasSignature);
  return (
    <div className={cn("flex flex-col gap-[3px]", m.fromMe ? "items-end" : "items-start")}>
      {showName && !m.fromMe && <span className="text-muted px-1 text-[12px]">{m.fromName || m.fromAddress}</span>}
      <div
        className={cn(
          "rounded-card max-w-[min(72%,640px)] border px-3.5 py-2.5 text-[14px] leading-[1.55] break-words whitespace-pre-wrap",
          m.fromMe
            ? "bg-accent-soft border-accent/30 text-text rounded-br-inner"
            : "bg-chip border-border text-text rounded-bl-inner",
        )}
      >
        {body.trim() || <span className="opacity-60">(no new text)</span>}
        {(cut || (canExpand && !full)) && (
          <button
            type="button"
            onClick={() => setFull(true)}
            className={cn(
              "mt-1 block cursor-pointer text-[12px] underline-offset-2 hover:underline",
              m.fromMe ? "text-text-soft" : "text-muted",
            )}
          >
            {cut ? "Show full mail" : m.hasQuote ? "Show quoted text" : "Show signature"}
          </button>
        )}
      </div>
      {attachments.map((a) => (
        <a
          key={a.idx}
          href={`/api/mail/attachments/${m.id}/${a.idx}`}
          target="_blank"
          rel="noopener"
          className="bg-chip border-border text-text-soft hover:border-border-strong inline-flex max-w-full items-center gap-2 rounded-full border px-3 py-1.5 text-[12px] no-underline transition-colors duration-150"
        >
          <span className="min-w-0 truncate">{a.filename}</span>
          <span className="text-muted num shrink-0 font-mono">{fileSize(a.size)}</span>
        </a>
      ))}
      <span className="text-faint num text-[12px]">{metaLine}</span>
    </div>
  );
}

function ChatMenu({
  onClose,
  pinned,
  convId,
  person,
  candidates,
}: {
  onClose: () => void;
  pinned: boolean;
  convId: number;
  person: { id: number; vip: boolean; addresses: string[] } | null;
  candidates: { id: number; name: string | null; address: string }[];
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onDown = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && onClose();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    setTimeout(() => window.addEventListener("mousedown", onDown));
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  const act = async (p: Promise<{ ok: boolean; error?: string }>, done: string) => {
    const r = await p;
    toast(r.ok ? { text: done } : { text: (r as { error: string }).error, error: true });
    onClose();
  };

  const item =
    "text-text hover:bg-card-hover focus-visible:bg-card-hover rounded-inner w-full cursor-pointer px-2.5 py-2 text-left text-[13px] transition-colors duration-150";
  return (
    <div
      ref={ref}
      role="menu"
      data-glass=""
      className="bg-[var(--color-card-hover)] border-border-strong rounded-card shadow-overlay absolute top-full right-4 z-30 mt-1 flex w-[300px] max-w-[calc(100vw-32px)] flex-col gap-0.5 border p-1"
    >
      <button
        role="menuitem"
        type="button"
        className={item}
        onClick={() => void act(pinConversation(convId, !pinned), pinned ? "Unpinned" : "Pinned")}
      >
        {pinned ? "Unpin chat" : "Pin chat"}
      </button>
      {person && (
        <button
          role="menuitem"
          type="button"
          className={item}
          onClick={() =>
            void act(setContactVip(person.id, !person.vip), person.vip ? "Removed from VIPs" : "Marked as VIP")
          }
        >
          {person.vip ? "Remove VIP" : "Mark as VIP"}
        </button>
      )}
      {person && candidates.length > 0 && (
        <>
          <span className="lbl px-3 pt-2 pb-1">Merge with</span>
          {candidates.map((c) => (
            <button
              role="menuitem"
              type="button"
              key={c.id}
              className={item}
              onClick={() =>
                void act(mergeContactsAction(person.id, c.id), `Merged ${c.name ?? c.address} into this chat`)
              }
            >
              {c.name ?? c.address}
              <span className="text-muted block truncate text-[11px]">{c.address}</span>
            </button>
          ))}
        </>
      )}
      {person && person.addresses.length > 1 && (
        <>
          <span className="lbl px-3 pt-2 pb-1">Split off address</span>
          {person.addresses.map((a) => (
            <button
              role="menuitem"
              type="button"
              key={a}
              className={item}
              onClick={() => void act(splitAddressAction(a), `${a} is its own chat again`)}
            >
              {a}
            </button>
          ))}
        </>
      )}
    </div>
  );
}
