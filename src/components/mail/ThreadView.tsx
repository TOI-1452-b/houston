"use client";
import Link from "next/link";
import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  aiDraft,
  aiShorter,
  aiSummary,
  archiveThreads,
  flagMessage,
  makeTask,
  moveThreads,
  notThisBox,
} from "@/app/(app)/mail/actions";
import type { MailFolder } from "@/db/schema/mail";
import type { ThreadView as ThreadData } from "@/server/mail/list";
import { summaryFinished } from "@/server/mail/quotes";
import { cn } from "@/lib/cn";
import { Avatar, Dot, Pill, selectClass, SoftButton, Tag } from "./bits";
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
  trash: () => void;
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
    /** The folder the list shows (null = a box): Archive becomes "Move to Inbox" outside the inbox. */
    folder?: string | null;
    /** The open thread's read state in the list, and the toggle shared with the U key. */
    unread: boolean;
    onToggleUnread: () => void;
    ai: boolean;
  }
>(function ThreadView(
  { data, accounts, mine, tz, undoSeconds, replyFromReceiving, onArchived, folder, unread, onToggleUnread, ai },
  ref,
) {
  const router = useRouter();
  const { thread, messages, account } = data;
  const [removedBoxes, setRemovedBoxes] = useState<Set<number>>(() => new Set());
  const boxes = data.boxes.filter((b) => !removedBoxes.has(b.id));
  const [menuOpen, setMenuOpen] = useState(false);
  const mineSet = useMemo(() => new Set(mine.map((m) => m.toLowerCase())), [mine]);
  const last = messages[messages.length - 1];
  const lastIncoming = [...messages].reverse().find((m) => !m.fromMe) ?? last;
  const defaultFrom = replyFromReceiving ? thread.accountId : (accounts[0]?.id ?? thread.accountId);

  const [expanded, setExpanded] = useState<Set<number>>(
    () => new Set(messages.filter((m, i) => i === messages.length - 1 || !m.seen).map((m) => m.id)),
  );
  // Messages that arrive while the thread is open (my own reply, a new mail) open expanded (MAIL-12).
  const [known, setKnown] = useState(() => new Set(messages.map((m) => m.id)));
  const added = messages.filter((m) => !known.has(m.id));
  if (added.length) {
    setKnown(new Set(messages.map((m) => m.id)));
    setExpanded((s) => new Set([...s, ...added.map((m) => m.id)]));
  }
  const [loadImages, setLoadImages] = useState(false);
  const [summary, setSummary] = useState<string | null>(
    thread.summary && summaryFinished(thread.summary) ? thread.summary : null,
  );
  const [summaryFailed, setSummaryFailed] = useState(false);
  const [from, setFrom] = useState(defaultFrom);
  const [reply, setReply] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const replyRef = useRef<HTMLTextAreaElement>(null);

  // ✦ summary for threads with 3+ messages (cached server-side).
  useEffect(() => {
    if (!ai || messages.length < 3 || (thread.summary && summaryFinished(thread.summary))) return;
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

  const inInbox = !folder || folder === "inbox";
  const flagged = messages.some((m) => m.flagged);

  /** Move the whole thread; the row leaves the list and the next thread opens. */
  const here = (folder ?? null) as MailFolder | null;
  const move = async (to: MailFolder, done: string) => {
    const r = await moveThreads([thread.id], to, here);
    if (!r.ok) return toast({ text: r.error, error: true });
    if (!r.data) return toast({ text: "Nothing to move." });
    toast({
      text: done,
      action: {
        label: "Undo",
        run: () => void moveThreads([thread.id], here ?? "inbox", to).then(() => router.refresh()),
      },
    });
    onArchived();
  };

  const doArchive = async () => {
    // Outside the inbox there is nothing to archive: E / the button bring the thread back instead (MAIL-14).
    if (!inInbox) {
      if (folder === "sent" || folder === "drafts") return toast({ text: "Nothing to archive here." });
      return move("inbox", "Moved to Inbox");
    }
    const r = await archiveThreads([thread.id]);
    if (!r.ok) return toast({ text: r.error, error: true });
    if (!r.data) return toast({ text: "Nothing to archive: this thread isn't in the inbox." });
    toast({ text: "Archived" });
    onArchived();
  };

  const doTrash = () => (folder === "trash" ? move("inbox", "Restored to Inbox") : move("trash", "Moved to Trash"));
  const replyAll = () => openCompose(replyPrefill(source(lastIncoming), mineSet, { all: true, accountId: from }));
  const forward = () => openCompose(forwardPrefill(source(last), from));

  useImperativeHandle(ref, () => ({
    reply: (all) => openCompose(replyPrefill(source(lastIncoming), mineSet, { all, accountId: from })),
    forward,
    focusReply: () => replyRef.current?.focus(),
    archive: () => void doArchive(),
    trash: () => void doTrash(),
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
    if (!r.ok || !r.data) return toast({ text: r.ok ? "Couldn't create the task." : r.error, error: true });
    const { taskId, projectId, existing } = r.data;
    const href = projectId ? `/projects/${projectId}?task=${taskId}` : `/projects?task=${taskId}`;
    // A second click opens the task made the first time instead of making a copy (MAIL-15).
    toast({ text: existing ? "This thread already has a task" : "Task created", action: { label: "Open", run: () => router.push(href) } });
  };

  const anyRemote = messages.some((m) => m.hasRemoteImages);
  const accChip = account ? `${account.label}` : "";

  return (
    <article
      aria-label="Conversation"
      className="bg-card @container flex min-h-0 min-w-0 flex-[2_1_480px] flex-col"
    >
      <div className="border-line flex flex-col gap-2.5 border-b px-5 pt-5 pb-3.5 @lg:px-6">
        <div className="flex flex-col gap-3 @xl:flex-row @xl:items-start @xl:justify-between">
          <h2
            className="font-display m-0 line-clamp-3 min-w-0 text-[20px] leading-[1.3] font-medium tracking-[-0.02em] break-words"
            title={thread.subject || undefined}
          >
            {thread.subject || "(no subject)"}
          </h2>
          <div className="flex shrink-0 flex-nowrap gap-1.5">
            {thread.conversationId && (
              <Link
                href={`/mail/chat/${thread.conversationId}`}
                aria-label="Open as chat"
                className="bg-chip text-text hover:bg-chip-hover inline-flex h-8 items-center rounded-full px-3.5 text-[13px] font-medium whitespace-nowrap no-underline transition-colors duration-150"
              >
                {/* Narrow pane: four actions must fit one row (ux-rules 4.6). */}
                <span className="@md:hidden">Chat</span>
                <span className="hidden @md:inline">Open as chat</span>
              </Link>
            )}
            {folder !== "sent" && folder !== "drafts" && (
              <SoftButton onClick={() => void doArchive()} aria-keyshortcuts="e">
                {inInbox ? "Archive" : "Move to Inbox"}
              </SoftButton>
            )}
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
            <span className="relative">
              <SoftButton
                aria-label="More actions"
                title="More actions"
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                className="px-2.5"
                onClick={() => setMenuOpen((v) => !v)}
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <circle cx="5" cy="12" r="1.7" />
                  <circle cx="12" cy="12" r="1.7" />
                  <circle cx="19" cy="12" r="1.7" />
                </svg>
              </SoftButton>
              {menuOpen && (
                <ThreadMenu
                  onClose={() => setMenuOpen(false)}
                  items={[
                    { label: "Reply all", key: "A", run: replyAll },
                    { label: "Forward", key: "F", run: forward },
                    {
                      label: flagged ? "Remove flag" : "Flag",
                      run: async () => {
                        const r = await flagMessage(last.id, !flagged);
                        toast(r.ok ? { text: flagged ? "Flag removed" : "Flagged", ms: 1500 } : { text: r.error, error: true });
                      },
                    },
                    folder === "spam"
                      ? { label: "Not spam", run: () => move("inbox", "Moved to Inbox") }
                      : { label: "Move to Spam", run: () => move("spam", "Moved to Spam") },
                    folder === "trash"
                      ? { label: "Restore to Inbox", run: () => move("inbox", "Restored to Inbox") }
                      : { label: "Delete", key: "#", run: () => move("trash", "Moved to Trash"), danger: true },
                  ]}
                />
              )}
            </span>
          </div>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {account && (
            <span className="rounded-chip bg-chip border-border text-text-soft inline-flex items-center gap-1.5 border px-1.5 py-px text-[11px] font-medium">
              <Dot color={account.color} size={7} />
              {accChip}
            </span>
          )}
          {boxes.map((b) => (
            <span
              key={b.id}
              className="rounded-chip bg-chip border-border text-text-soft inline-flex items-center gap-0.5 border py-px pr-0.5 pl-1.5 text-[11px] font-medium"
              title={b.reason ?? undefined}
            >
              {b.name}
              <button
                type="button"
                aria-label={`Not ${b.name}`}
                title="Not this box"
                className="text-muted hover:text-text hover:bg-chip-hover rounded-chip grid h-4 w-4 cursor-pointer place-items-center"
                onClick={async () => {
                  const r = await notThisBox(last.id, b.id);
                  if (!r.ok) return toast({ text: r.error, error: true });
                  setRemovedBoxes((s) => new Set(s).add(b.id));
                  // Only prompt boxes learn from this; a rule box just drops this thread.
                  toast({
                    text:
                      b.kind === "prompt"
                        ? `Removed from ${b.name}. Similar mail will be sorted out too.`
                        : `Removed from ${b.name}.`,
                  });
                }}
              >
                ×
              </button>
            </span>
          ))}
          <span className="rounded-chip bg-inner border-line text-muted border px-1.5 py-px text-[11px] font-medium">
            <span className="num font-mono">{messages.length}</span> {messages.length === 1 ? "message" : "messages"}
          </span>
          {anyRemote && !loadImages && (
            <button
              type="button"
              onClick={() => setLoadImages(true)}
              className="rounded-chip bg-accent-soft border-accent/45 text-accent-text hover:border-accent cursor-pointer border px-1.5 py-px text-[11px] font-medium transition-colors duration-150"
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
          <div className="bg-inner border-line rounded-inner flex flex-col gap-1 border px-4 py-3">
            <span className="lbl text-blue">✦ Summary</span>
            <span className="text-text-soft text-[14px] leading-[1.55]">{summary ?? "Summarizing…"}</span>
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
              className="border-line text-muted hover:text-text flex cursor-pointer justify-between gap-3 border-b py-2.5 text-left text-[13px] transition-colors duration-150"
            >
              <span className="min-w-0 truncate">
                {m.fromMe ? "You" : m.contactName || m.fromName || m.fromAddress}, {firstLine(m)}
              </span>
              <span className="num shrink-0 text-right font-mono text-[12px]">{stampTime(m.date, tz)}</span>
            </button>
          ),
        )}
      </div>

      <div className="border-line flex flex-col gap-2 border-t px-4 pt-3 pb-4">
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
            className="bg-inner text-text placeholder:text-faint hover:border-border-strong focus:border-border-strong focus-visible:border-focus rounded-inner border-border max-h-60 min-h-[52px] flex-1 resize-y border px-3 py-2.5 text-[14px] leading-[1.5] transition-colors duration-150 field-sizing-content focus-visible:outline-none"
          />
          <SoftButton
            onClick={() => void send()}
            disabled={busy === "send" || !reply.trim()}
            className="h-9 px-4"
          >
            Send
          </SoftButton>
        </div>
      </div>
    </article>
  );
});

/** Collapsed message line: the new text only, never the quoted mail below it (MAIL-17). */
function firstLine(m: Msg): string {
  const raw = m.text ?? "";
  const own = m.quotedFrom != null ? raw.slice(0, m.quotedFrom) : raw;
  const t = own.replace(/\s+/g, " ").trim();
  return t.slice(0, 90) || m.subject;
}

function ThreadMenu({
  onClose,
  items,
}: {
  onClose: () => void;
  items: { label: string; key?: string; danger?: boolean; run: () => void | Promise<void> }[];
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onDown = (e: MouseEvent) => !ref.current?.parentElement?.contains(e.target as Node) && onClose();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    ref.current?.querySelector<HTMLButtonElement>("button")?.focus();
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);
  return (
    <div
      ref={ref}
      role="menu"
      aria-label="More actions"
      onKeyDown={(e) => {
        if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
        e.preventDefault();
        const list = [...(ref.current?.querySelectorAll<HTMLButtonElement>("button") ?? [])];
        const i = list.indexOf(document.activeElement as HTMLButtonElement);
        list[(i + (e.key === "ArrowDown" ? 1 : -1) + list.length) % list.length]?.focus();
      }}
      data-glass=""
      className="bg-[var(--color-card-hover)] border-border-strong rounded-card shadow-overlay absolute top-full right-0 z-30 mt-1 flex w-[200px] flex-col gap-0.5 border p-1"
    >
      {items.map((it) => (
        <button
          key={it.label}
          role="menuitem"
          type="button"
          className={cn(
            "hover:bg-card-hover focus-visible:bg-card-hover rounded-inner flex h-9 w-full cursor-pointer items-center justify-between px-2.5 text-left text-[13px] transition-colors duration-150",
            it.danger ? "text-bad" : "text-text",
          )}
          onClick={() => {
            onClose();
            void it.run();
          }}
        >
          {it.label}
          {it.key && (
            <kbd className="rounded-chip border-border-strong bg-inner text-muted inline-grid h-5 min-w-5 place-items-center border px-1 font-mono text-[11px]">
              {it.key}
            </kbd>
          )}
        </button>
      ))}
    </div>
  );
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
          <Avatar name={m.fromMe ? "You" : name} color={m.avatarColor ?? undefined} size={32} />
          <span className="flex min-w-0 flex-col">
            <span className="truncate font-medium" title={m.fromAddress}>
              {name}
              {m.sentBy === "claude_mcp" && (
                <Tag ai className="ml-2">
                  Sent by Claude
                </Tag>
              )}
              {m.pending && m.folder !== "drafts" && <Tag className="ml-2">Sending…</Tag>}
              {m.folder === "drafts" && <Tag className="ml-2">Draft</Tag>}
            </span>
            <span className="text-muted truncate text-[12px]" title={toLine}>
              {toLine}
            </span>
          </span>
        </span>
        <span className="text-muted num shrink-0 text-right font-mono text-[12px]">{stampTime(m.date, tz)}</span>
      </div>
      {m.html ? (
        <MailHtml html={m.html} loadImages={loadImages} title={`Message from ${name}`} />
      ) : (
        <p className="text-text m-0 max-w-[68ch] text-[15px] leading-[1.6] break-words whitespace-pre-wrap [overflow-wrap:anywhere]">
          {body}
        </p>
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
              bcc: m.bcc ?? [],
              subject: m.subject,
              text: m.text ?? "",
              html: m.html,
              attachments: (m.attachments ?? []).flatMap((a) =>
                a.key ? [{ filename: a.filename, contentType: a.contentType, size: a.size, key: a.key }] : [],
              ),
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
                "bg-chip border-border text-text-soft hover:border-border-strong inline-flex max-w-full items-center gap-2 rounded-full border px-3 py-1.5 text-[12px] no-underline transition-colors duration-150",
                !a.key && "opacity-60",
              )}
              title={a.key ? "Open" : "Not stored yet (too large or still syncing)"}
            >
              <span className="min-w-0 truncate">{a.filename}</span>
              <span className="text-muted num shrink-0 font-mono">{fileSize(a.size)}</span>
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
