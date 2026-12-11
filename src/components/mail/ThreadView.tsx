"use client";
import Link from "next/link";
import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { aiDraft, aiShorter, aiSummary, archiveThreads, makeTask, notThisBox } from "@/app/(app)/mail/actions";
import type { ThreadView as ThreadData } from "@/server/mail/list";
import { cn } from "@/lib/cn";
import { Avatar, Pill, selectClass, SoftButton, Tag } from "./bits";
import { openCompose, toast } from "./events";
import { fileSize, stampTime } from "./format";
import { MailHtml } from "./MailHtml";
import { forwardPrefill, replyPrefill, replyRecipients, replySubject, type ReplySource } from "./reply";
import { sendWithUndo } from "./send-client";
import type { ComposeAccount } from "./ComposePanel";

export type ThreadHandle = {
  reply: (all: boolean) => void;
  forward: () => void;
  focusReply: () => void;
  archive: () => void;
};

type Msg = ThreadData["messages"][number];

function source(m: Msg): ReplySource {
  return {
    ...m,
    fromName: m.fromName ?? null,
    text: m.text ?? "",
    cc: m.cc ?? [],
    replyTo: m.replyTo ?? [],
    to: m.to ?? [],
  };
}

/** Right column of the inbox (VITA-128): header, summary, collapsed history, quick reply. */
export const ThreadView = forwardRef<
  ThreadHandle,
  {
    data: ThreadData;
    accounts: ComposeAccount[];
    mine: string[];
    tz: string;
    undoSeconds: number;
    replyFromReceiving: boolean;
    onArchived: () => void;
    /** The open thread's read state in the list, and the toggle shared with the U key. */
    unread: boolean;
    onToggleUnread: () => void;
    ai: boolean;
  }
>(function ThreadView(
  { data, accounts, mine, tz, undoSeconds, replyFromReceiving, onArchived, unread, onToggleUnread, ai },
  ref,
) {
  const { thread, messages, boxes, account } = data;
  const mineSet = useMemo(() => new Set(mine.map((m) => m.toLowerCase())), [mine]);
  const last = messages[messages.length - 1];
  const lastIncoming = [...messages].reverse().find((m) => !m.fromMe) ?? last;
  const defaultFrom = replyFromReceiving ? thread.accountId : (accounts[0]?.id ?? thread.accountId);

  const [expanded, setExpanded] = useState<Set<number>>(
    () => new Set(messages.filter((m, i) => i === messages.length - 1 || !m.seen).map((m) => m.id)),
  );
  const [loadImages, setLoadImages] = useState(false);
  const [summary, setSummary] = useState<string | null>(thread.summary ?? null);
  const [summaryFailed, setSummaryFailed] = useState(false);
  const [from, setFrom] = useState(defaultFrom);
  const [reply, setReply] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const replyRef = useRef<HTMLTextAreaElement>(null);

  // ✦ summary for threads with 3+ messages (cached server-side).
  useEffect(() => {
    if (!ai || messages.length < 3 || thread.summary) return;
    let alive = true;
    void aiSummary(thread.id).then((r) => {
      if (!alive) return;
      if (r.ok && r.data) setSummary(r.data);
      else setSummaryFailed(true);
    });
    return () => {
      alive = false;
    };
  }, [thread.id, thread.summary, messages.length, ai]);

  const doArchive = async () => {
    const r = await archiveThreads([thread.id]);
    if (!r.ok) return toast({ text: r.error, error: true });
    toast({ text: "Archived" });
    onArchived();
  };

  useImperativeHandle(ref, () => ({
    reply: (all) => openCompose(replyPrefill(source(lastIncoming), mineSet, { all, accountId: from })),
    forward: () => openCompose(forwardPrefill(source(last), from)),
    focusReply: () => replyRef.current?.focus(),
    archive: () => void doArchive(),
  }));

  const send = async () => {
    if (!reply.trim()) return;
    const r = replyRecipients(source(lastIncoming), mineSet, false);
    if (!r.to.length) return toast({ text: "No one to reply to in this thread.", error: true });
    setBusy("send");
    const text = reply;
    const ok = await sendWithUndo(
      {
        accountId: from,
        to: r.to,
        cc: r.cc,
        subject: replySubject(lastIncoming.subject),
        text,
        replyToMessageId: lastIncoming.id,
      },
      { undoSeconds, onUndo: () => setReply(text) },
    );
    setBusy(null);
    if (ok) setReply("");
  };

  const draft = async () => {
    setBusy("draft");
    const r = await aiDraft({ threadId: thread.id, current: reply || undefined });
    setBusy(null);
    if (r.ok && r.data) setReply(r.data);
    else if (!r.ok) toast({ text: r.error, error: true });
  };

  const shorter = async () => {
    if (!reply.trim()) return;
    setBusy("shorter");
    const r = await aiShorter(reply);
    setBusy(null);
    if (r.ok && r.data) setReply(r.data);
    else if (!r.ok) toast({ text: r.error, error: true });
  };

  const task = async () => {
    const r = await makeTask(last.id);
    if (!r.ok) return toast({ text: r.error, error: true });
    toast({ text: "Task created" });
  };

  const anyRemote = messages.some((m) => m.hasRemoteImages);
  const accChip = account ? `${account.label}` : "";

  return (
    <article
      aria-label="Conversation"
      className="bg-card border-border @container flex min-h-0 min-w-0 flex-[2_1_480px] flex-col rounded-3xl border"
    >
      <div className="border-border flex flex-col gap-2 border-b px-5 pt-5 pb-3.5 @lg:px-6">
        <div className="flex flex-col gap-3 @xl:flex-row @xl:items-start @xl:justify-between">
          <h2 className="font-display m-0 min-w-0 text-[22px] leading-tight font-light break-words @lg:text-[24px]">
            {thread.subject || "(no subject)"}
          </h2>
          <div className="flex shrink-0 flex-nowrap gap-1.5">
            {thread.conversationId && (
              <Link
                href={`/mail/chat/${thread.conversationId}`}
                aria-label="Open as chat"
                className="bg-chip text-text rounded-full px-3 py-[7px] text-[13px] whitespace-nowrap no-underline hover:bg-[#2A2A28]"
              >
                {/* Narrow pane: four actions must fit one row (ux-rules 4.6). */}
                <span className="@md:hidden">Chat</span>
                <span className="hidden @md:inline">Open as chat</span>
              </Link>
            )}
            <SoftButton onClick={() => void doArchive()} aria-keyshortcuts="e">
              Archive
            </SoftButton>
            <SoftButton onClick={() => void task()}>Make task</SoftButton>
            <SoftButton
              onClick={onToggleUnread}
              aria-keyshortcuts="u"
              aria-label={unread ? "Mark read" : "Mark unread"}
              title={unread ? "Mark read (U)" : "Mark unread (U)"}
              className="px-2.5"
            >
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
              >
                <path d="M20 12v6a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h8" />
                <path d="M4 8l8 5 4-2.5" />
                <circle cx="19" cy="5" r="2.5" fill={unread ? "none" : "currentColor"} />
              </svg>
            </SoftButton>
          </div>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {account && (
            <span
              className="rounded-full px-2 py-0.5 text-[11px]"
              style={{ background: `${account.color}2E`, color: account.color }}
            >
              {accChip}
            </span>
          )}
          {boxes.map((b) => (
            <span
              key={b.id}
              className="bg-line inline-flex items-center gap-1 rounded-full py-0.5 pr-1 pl-2 text-[11px] text-[#C9C6BE]"
              title={b.reason ?? undefined}
            >
              {b.name}
              <button
                type="button"
                aria-label={`Not ${b.name}`}
                title="Not this box"
                className="text-muted hover:text-text cursor-pointer px-1"
                onClick={async () => {
                  const r = await notThisBox(last.id, b.id);
                  toast(
                    r.ok
                      ? { text: `Removed from ${b.name}. Similar mail will be sorted out too.` }
                      : { text: r.error, error: true },
                  );
                }}
              >
                ×
              </button>
            </span>
          ))}
          <span className="bg-line num rounded-full px-2 py-0.5 text-[11px] text-[#C9C6BE]">
            {messages.length} {messages.length === 1 ? "message" : "messages"}
          </span>
          {anyRemote && !loadImages && (
            <button
              type="button"
              onClick={() => setLoadImages(true)}
              className="text-accent cursor-pointer rounded-full bg-[rgba(240,138,110,.14)] px-2 py-0.5 text-[11px]"
            >
              Load images
            </button>
          )}
        </div>
      </div>

      <div
        className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain px-5 py-4 @lg:px-6"
        tabIndex={0}
        aria-label="Messages"
      >
        {(ai || summary) && messages.length >= 3 && !summaryFailed && (
          <div className="bg-inner flex flex-col gap-1 rounded-2xl px-4 py-3.5">
            <span className="lbl text-text">✦ Summary</span>
            <span className="text-text-soft text-[13px]">{summary ?? "Summarizing…"}</span>
          </div>
        )}
        {messages.map((m) =>
          expanded.has(m.id) ? (
            <MessageFull key={m.id} m={m} tz={tz} loadImages={loadImages} mine={mineSet} />
          ) : (
            <button
              type="button"
              key={m.id}
              onClick={() => setExpanded((s) => new Set(s).add(m.id))}
              className="border-border text-muted hover:text-text flex cursor-pointer justify-between gap-3 border-b py-2.5 text-left text-[13px]"
            >
              <span className="min-w-0 truncate">
                {m.fromMe ? "You" : m.contactName || m.fromName || m.fromAddress} · {firstLine(m)}
              </span>
              <span className="shrink-0 font-mono text-[11px]">{stampTime(m.date, tz)}</span>
            </button>
          ),
        )}
      </div>

      <div className="border-border flex flex-col gap-2 border-t px-4 pt-3 pb-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-muted text-[12px]">Reply as</span>
          <select
            aria-label="Reply from account"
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
          <span className="ml-auto flex gap-1.5">
            <Pill onClick={() => void draft()} disabled={!!busy}>
              {busy === "draft" ? "✦ Drafting…" : "✦ Draft reply"}
            </Pill>
            <Pill onClick={() => void shorter()} disabled={!!busy || !reply.trim()}>
              {busy === "shorter" ? "Shortening…" : "Shorter"}
            </Pill>
          </span>
        </div>
        <div className="flex items-end gap-2">
          <textarea
            ref={replyRef}
            rows={2}
            aria-label="Reply"
            placeholder="Write a reply…"
            value={reply}
            onChange={(e) => setReply(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                void send();
              }
              if (e.key === "Escape") e.currentTarget.blur();
            }}
            className="bg-ground text-text placeholder:text-faint focus:border-border-strong max-h-60 min-h-[52px] flex-1 resize-y rounded-2xl border border-[#2E2E2B] px-3.5 py-3 text-sm outline-none field-sizing-content"
          />
          <SoftButton
            primary
            onClick={() => void send()}
            disabled={busy === "send" || !reply.trim()}
            className="px-[18px] py-3"
          >
            Send
          </SoftButton>
        </div>
      </div>
    </article>
  );
});

function firstLine(m: Msg): string {
  const t = (m.text ?? "").replace(/\s+/g, " ").trim();
  return t.slice(0, 90) || m.subject;
}

function MessageFull({ m, tz, loadImages, mine }: { m: Msg; tz: string; loadImages: boolean; mine: Set<string> }) {
  const [showQuote, setShowQuote] = useState(false);
  const name = m.fromMe ? "You" : m.contactName || m.fromName || m.fromAddress;
  const toLine = describeTo(m, mine);
  const text = m.text ?? "";
  const cut = m.quotedFrom ?? null;
  const body = cut != null && !showQuote ? text.slice(0, cut).trimEnd() : text;
  const visibleAtt = (m.attachments ?? []).filter((a) => !a.inline);
  return (
    <div className="flex flex-col gap-2.5 pt-1.5 pb-2">
      <div className="flex justify-between gap-3">
        <span className="flex min-w-0 items-center gap-2.5">
          <Avatar name={m.fromMe ? "You" : name} color={m.avatarColor ?? "#2C2C2A"} size={32} />
          <span className="flex min-w-0 flex-col">
            <span className="truncate font-medium" title={m.fromAddress}>
              {name}
              {m.sentBy === "claude_mcp" && (
                <Tag ai className="ml-2">
                  Sent by Claude
                </Tag>
              )}
              {m.pending && <Tag className="ml-2">Sending…</Tag>}
              {m.folder === "drafts" && <Tag className="ml-2">Draft</Tag>}
            </span>
            <span className="text-muted truncate text-[12px]" title={toLine}>
              {toLine}
            </span>
          </span>
        </span>
        <span className="text-muted shrink-0 font-mono text-[11px]">{stampTime(m.date, tz)}</span>
      </div>
      {m.html ? (
        <MailHtml html={m.html} loadImages={loadImages} title={`Message from ${name}`} />
      ) : (
        <p className="text-text-soft m-0 max-w-[68ch] text-sm whitespace-pre-wrap">{body}</p>
      )}
      {!m.html && cut != null && (
        <button
          type="button"
          onClick={() => setShowQuote((v) => !v)}
          className="text-muted hover:text-text w-fit cursor-pointer text-[12px] hover:underline"
        >
          {showQuote ? "Hide quoted text" : "Show quoted text"}
        </button>
      )}
      {m.folder === "drafts" && (
        <SoftButton
          className="w-fit"
          onClick={() =>
            openCompose({
              accountId: m.accountId,
              to: m.to ?? [],
              cc: m.cc ?? [],
              subject: m.subject,
              text: m.text ?? "",
              draftId: m.draftId,
            })
          }
        >
          Continue editing
        </SoftButton>
      )}
      {visibleAtt.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {visibleAtt.map((a) => (
            <a
              key={a.idx}
              href={`/api/mail/attachments/${m.id}/${a.idx}`}
              target="_blank"
              rel="noopener"
              className={cn(
                "bg-inner inline-flex max-w-full items-center gap-2 rounded-[10px] px-2.5 py-1.5 text-[12px] text-[#C9C6BE] no-underline hover:bg-[#262624]",
                !a.key && "opacity-60",
              )}
              title={a.key ? "Open" : "Not stored yet (too large or still syncing)"}
            >
              <span className="min-w-0 truncate">{a.filename}</span>
              <span className="text-muted num shrink-0">{fileSize(a.size)}</span>
            </a>
          ))}
        </div>
      )}
    </div>
  );
}

function describeTo(m: Msg, mine: Set<string>): string {
  const label = (a: { address: string; name?: string }) =>
    mine.has(a.address.toLowerCase()) ? "you" : a.name || a.address;
  const to = (m.to ?? []).map(label);
  const cc = (m.cc ?? []).map(label);
  const parts = [`to ${to.slice(0, 3).join(", ")}${to.length > 3 ? ` +${to.length - 3}` : ""}`];
  if (cc.length) parts.push(`cc ${cc.slice(0, 2).join(", ")}${cc.length > 2 ? ` +${cc.length - 2}` : ""}`);
  return parts.join(", ");
}
