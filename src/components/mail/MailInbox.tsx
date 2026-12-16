"use client";
import Link from "next/link";
import { SettingsLink } from "@/components/settings/SettingsLink";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { setThreadsSeen } from "@/app/(app)/mail/actions";
import type { BoxCount, MailRow, MailSort, ThreadView as ThreadData } from "@/server/mail/list";
import { cn } from "@/lib/cn";
import { Panels } from "@/components/ui/layout";
import { Dot, Pill, selectClass, Tag } from "./bits";
import { focusMailSearch } from "./MailHeaderActions";
import type { ComposeAccount } from "./ComposePanel";
import { openCompose, toast } from "./events";
import { shortTime } from "./format";
import { syncLine } from "./sync-status";
import type { SyncProgress } from "@/server/mail/sync-progress";
import { ThreadView, type ThreadHandle } from "./ThreadView";
import { toSearch, type InboxState } from "./inbox-params";

type Counts = {
  boxes: BoxCount[];
  accounts: {
    id: number;
    label: string;
    address: string;
    color: string;
    unread: number;
    status: string;
    provider: string;
    progress?: SyncProgress;
  }[];
  drafts: number;
  personalFilter: boolean;
};

const ROW = 88;
const PAGE = 60;
const FOLDERS = [
  { key: "sent", label: "Sent" },
  { key: "drafts", label: "Drafts" },
  { key: "archive", label: "Archive" },
  { key: "spam", label: "Spam" },
  { key: "trash", label: "Trash" },
];

/** Reading-pane text for an empty folder (MAIL-18). */
const EMPTY_TEXT: Record<string, string> = {
  sent: "Nothing sent yet.",
  drafts: "No drafts.",
  archive: "Nothing archived.",
  spam: "No spam.",
  trash: "Trash is empty.",
};
const SORTS: { key: MailSort; label: string }[] = [
  { key: "newest", label: "Newest first" },
  { key: "oldest_unanswered", label: "Oldest unanswered" },
  { key: "importance", label: "Importance" },
  { key: "sender", label: "Sender A–Z" },
];

/** Three-column unified inbox (VITA-128). Filters, sort and box live in the URL. */
export function MailInbox({
  counts,
  list,
  state,
  initialThread,
  accounts,
  mine,
  tz,
  undoSeconds,
  replyFromReceiving,
  defaultSort,
  ai,
}: {
  counts: Counts;
  list: { rows: MailRow[]; total: number; title: string; boxKey: string | null };
  state: InboxState;
  initialThread: ThreadData | null;
  accounts: ComposeAccount[];
  mine: string[];
  tz: string;
  undoSeconds: number;
  replyFromReceiving: boolean;
  defaultSort: MailSort;
  ai: boolean;
}) {
  const router = useRouter();
  const params = useSearchParams();
  const listKey = toSearch({ ...state, thread: null });
  // Rows: new server data replaces the first page; for the same query, rows loaded
  // beyond it (infinite scroll) are kept. Derived during render, not in an effect.
  const [rowState, setRowState] = useState({ key: listKey, src: list.rows, rows: list.rows });
  if (rowState.src !== list.rows) {
    const keep =
      rowState.key === listKey
        ? rowState.rows.slice(list.rows.length).filter((r) => !list.rows.some((x) => x.threadId === r.threadId))
        : [];
    setRowState({ key: listKey, src: list.rows, rows: [...list.rows, ...keep] });
  }
  const rows = rowState.rows;
  const setRows = useCallback(
    (fn: (rs: MailRow[]) => MailRow[]) => setRowState((s) => ({ ...s, rows: fn(s.rows) })),
    [],
  );

  // The open thread follows the URL (pushState keeps useSearchParams in sync, so back works).
  const threadId = Number(params.get("thread")) || null;
  const [fetched, setFetched] = useState<ThreadData | null>(null);
  const thread =
    initialThread?.thread.id === threadId ? initialThread : fetched?.thread.id === threadId ? fetched : null;
  const threadRef = useRef<ThreadHandle>(null);
  const loading = useRef(false);

  useEffect(() => {
    if (!threadId || initialThread?.thread.id === threadId) return;
    let alive = true;
    void fetch(`/api/mail/thread/${threadId}`)
      .then((r) => (r.ok ? (r.json() as Promise<ThreadData>) : null))
      .then((d) => alive && d && setFetched(d));
    return () => {
      alive = false;
    };
  }, [threadId, initialThread]);

  const closeThread = useCallback(() => window.history.pushState(null, "", `/mail?${listKey}`), [listKey]);

  // ⌘K "Compose mail" lands here with ?compose=1.
  useEffect(() => {
    if (params.get("compose") !== "1") return;
    const sp = new URLSearchParams(params.toString());
    sp.delete("compose");
    router.replace(`/mail?${sp}`, { scroll: false });
    setTimeout(() => openCompose(), 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const open = useCallback(
    (id: number) => {
      const row = rows.find((r) => r.threadId === id);
      window.history.pushState(null, "", `/mail?${toSearch({ ...state, thread: id })}`);
      if (row && row.unread > 0) {
        setRows((rs) => rs.map((r) => (r.threadId === id ? { ...r, unread: 0 } : r)));
        void setThreadsSeen([id], true);
      }
    },
    [rows, state, setRows],
  );

  const go = (patch: Partial<InboxState>) => router.push(`/mail?${toSearch({ ...state, thread: null, ...patch })}`);

  const loadMore = useCallback(async () => {
    if (loading.current || rows.length >= list.total) return;
    loading.current = true;
    try {
      const r = await fetch(`/api/mail/list?${listKey}&offset=${rows.length}&limit=${PAGE}`);
      if (r.ok) {
        const d = (await r.json()) as { rows: MailRow[] };
        setRows((prev) => [...prev, ...d.rows.filter((x) => !prev.some((p) => p.threadId === x.threadId))]);
      }
    } finally {
      loading.current = false;
    }
  }, [rows.length, list.total, listKey, setRows]);

  const selectedIndex = rows.findIndex((r) => r.threadId === threadId);
  const openUnread = (rows[selectedIndex]?.unread ?? 0) > 0;

  // U and the thread toolbar: flip the open thread between read and unread.
  const toggleUnread = () => {
    if (!threadId) return;
    const unread = !openUnread;
    setRows((rs) => rs.map((r) => (r.threadId === threadId ? { ...r, unread: unread ? 1 : 0 } : r)));
    void setThreadsSeen([threadId], !unread).then((r) => !r.ok && toast({ text: r.error, error: true }));
    toast({ text: unread ? "Marked unread" : "Marked read", ms: 1500 });
  };

  // Keyboard (VITA-128): J/K, E, R, A, F, C, /, U, G then I/S/D.
  useEffect(() => {
    let g = false;
    let gTimer: ReturnType<typeof setTimeout> | undefined;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (t && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName))) return;
      // While the compose panel is open, inbox keys never act on the thread behind it (MAIL-7).
      if (document.querySelector('aside[aria-label="Compose"]')) return;
      const k = e.key.toLowerCase();
      if (g) {
        g = false;
        clearTimeout(gTimer);
        if (k === "i") return go({ box: "focus", folder: null, account: null, q: null });
        if (k === "s") return go({ box: null, folder: "sent", q: null });
        if (k === "d") return go({ box: null, folder: "drafts", q: null });
      }
      if (k === "g") {
        g = true;
        gTimer = setTimeout(() => (g = false), 1200);
        return;
      }
      if (k === "j" || k === "k") {
        e.preventDefault();
        const next = selectedIndex + (k === "j" ? 1 : -1);
        const row = rows[Math.max(0, Math.min(rows.length - 1, selectedIndex < 0 ? 0 : next))];
        if (row) {
          open(row.threadId);
          document.getElementById(`mail-row-${row.threadId}`)?.scrollIntoView({ block: "nearest" });
          if (next >= rows.length - 10) void loadMore();
        }
        return;
      }
      if (k === "/") {
        e.preventDefault();
        focusMailSearch();
        return;
      }
      if (k === "c") {
        e.preventDefault();
        openCompose();
        return;
      }
      if (!threadId) return;
      if (e.key === "#" || e.key === "Delete") {
        e.preventDefault();
        threadRef.current?.trash();
        return;
      }
      if (k === "e") threadRef.current?.archive();
      else if (k === "r") {
        e.preventDefault();
        threadRef.current?.focusReply();
      } else if (k === "a") threadRef.current?.reply(true);
      else if (k === "f") threadRef.current?.forward();
      else if (k === "u") toggleUnread();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      clearTimeout(gTimer);
    };
  });

  /** The open thread left this list (archived, deleted, moved): open the next one. */
  const onArchived = () => {
    const idx = selectedIndex;
    const nextRow = rows[idx + 1] ?? rows[idx - 1];
    setRows((rs) => rs.filter((r) => r.threadId !== threadId));
    if (nextRow) open(nextRow.threadId);
    else closeThread();
  };

  const isFocus = state.box === "focus" || (!state.box && !state.folder && !state.account && !state.q);
  const activeBox =
    !state.q && !state.folder && !state.account
      ? counts.boxes.find((b) => b.key === (state.box ?? "focus"))
      : undefined;
  const subtitle = state.q
    ? `${list.total} ${list.total === 1 ? "result" : "results"}`
    : `${list.total} ${list.total === 1 ? "thread" : "threads"}`;
  const subtitleTitle = isFocus && counts.personalFilter ? "Focus shows mail sent to you personally" : undefined;
  const sortOptions = SORTS.map((s) => (
    <option key={s.key} value={s.key}>
      {s.label}
    </option>
  ));
  const sortValue = state.sort ?? defaultSort;
  const onSort = (e: React.ChangeEvent<HTMLSelectElement>) => go({ sort: e.target.value as MailSort });
  // Below lg the sort is an icon (the native picker opens on tap), so the box picker gets the width (MAIL-16).
  const sortSelect = (
    <>
      <span className="bg-inner border-border hover:border-border-strong rounded-inner text-text-soft focus-within:border-focus relative grid h-8 w-8 shrink-0 place-items-center border transition-colors duration-150 lg:hidden">
        <svg
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          aria-hidden="true"
        >
          <path d="M7 4v16M7 20l-3-3M7 20l3-3M17 20V4M17 4l-3 3M17 4l3 3" />
        </svg>
        <select
          aria-label="Sort"
          title={SORTS.find((x) => x.key === sortValue)?.label}
          className="absolute inset-0 cursor-pointer opacity-0"
          value={sortValue}
          onChange={onSort}
        >
          {sortOptions}
        </select>
      </span>
      <select
        aria-label="Sort"
        className={cn(selectClass, "hidden max-w-[150px] shrink-0 lg:block")}
        value={sortValue}
        onChange={onSort}
      >
        {sortOptions}
      </select>
    </>
  );
  const [showEmpty, setShowEmpty] = useState(false);
  // "Empty" = no threads at all; a box with only read mail stays (MAIL-9).
  const emptyBoxes = counts.boxes.filter(
    (b) => b.total === 0 && b.key !== "focus" && b.key !== "everything" && b.key !== activeBox?.key,
  );
  const shownBoxes = showEmpty ? counts.boxes : counts.boxes.filter((b) => !emptyBoxes.includes(b));

  return (
    <Panels className="min-h-[560px] flex-1 grid-rows-[minmax(0,1fr)]">
      {/* One flex row inside the seam surface: the panes keep their flex sizing and hide/show as before. */}
      <div className="flex min-h-0 min-w-0 gap-px">
        <aside
          aria-label="Boxes"
          className={cn(
            "bg-card hidden min-h-0 w-[236px] shrink-0 flex-col gap-0.5 overflow-y-auto overscroll-contain px-2 py-3 lg:flex",
          )}
        >
          <span className="lbl px-2.5 py-1.5">Smart boxes</span>
          {shownBoxes.map((b) => (
            <BoxLink
              key={b.key}
              href={`/mail?${toSearch({ box: b.key })}`}
              active={activeBox?.key === b.key}
              label={b.name}
              count={b.count}
              countTitle={b.key === "waiting" ? "Threads waiting for a reply" : "Unread threads"}
              dim={b.total === 0}
            />
          ))}
          {emptyBoxes.length > 0 && (
            <button
              type="button"
              onClick={() => setShowEmpty((v) => !v)}
              aria-expanded={showEmpty}
              className="text-faint hover:text-text rounded-inner w-fit cursor-pointer px-2.5 py-1.5 text-left text-[13px] transition-colors duration-150"
            >
              {showEmpty ? "Hide empty boxes" : `Show empty (${emptyBoxes.length})`}
            </button>
          )}
          <span className="lbl px-2.5 pt-4 pb-1.5">Accounts</span>
          {counts.accounts.map((a) => {
            const line = syncLine(a.progress, a.provider);
            return (
              <div key={a.id} className="flex flex-col">
                <BoxLink
                  href={`/mail?${toSearch({ account: a.id, box: "everything" })}`}
                  active={state.account === a.id && !state.folder}
                  icon={<Dot color={a.color} />}
                  label={a.address}
                  title={a.label === a.address ? a.address : `${a.label} (${a.address})`}
                  count={a.unread}
                  countTitle="Unread threads"
                  warn={a.status === "error" || a.status === "needs_auth"}
                />
                {line && (
                  <span
                    className="text-blue truncate pr-2.5 pb-1 pl-[38px] text-[12px]"
                    role="status"
                    title={line}
                    suppressHydrationWarning
                  >
                    {line}
                  </span>
                )}
              </div>
            );
          })}
          <SettingsLink
            to="mail.mailboxes"
            className="text-muted hover:bg-card-hover hover:text-text rounded-inner flex h-9 items-center gap-2.5 px-2.5 text-[13px] no-underline transition-colors duration-150"
          >
            <span className="grid w-[18px] shrink-0 place-items-center" aria-hidden="true">
              +
            </span>
            Connect mailbox
          </SettingsLink>
          <span className="lbl px-2.5 pt-4 pb-1.5">Folders</span>
          {FOLDERS.map((f) => (
            <BoxLink
              key={f.key}
              href={`/mail?${toSearch({ folder: f.key })}`}
              active={state.folder === f.key}
              label={f.label}
              count={f.key === "drafts" ? counts.drafts : undefined}
              countTitle="Drafts"
            />
          ))}
        </aside>

        <section
          aria-label="Message list"
          className={cn(
            "bg-card @container min-h-0 min-w-[280px] flex-[1_1_380px] flex-col md:max-w-[460px]",
            threadId ? "hidden md:flex" : "flex",
          )}
        >
          <div className="border-line flex flex-col gap-2.5 border-b px-4 pt-4 pb-3">
            <div className="flex min-w-0 items-center gap-3">
              <h2
                className={cn(
                  "m-0 min-w-0 flex-1 truncate text-[17px] font-medium tracking-[-0.02em]",
                  !state.q && "hidden lg:block",
                )}
                title={state.q ? `Search: ${state.q}` : list.title}
              >
                {state.q ? `Search: ${state.q}` : list.title}
              </h2>
              {!state.q && (
                <select
                  aria-label="Box"
                  className={cn(selectClass, "min-w-0 flex-1 text-[13px] lg:hidden")}
                  value={
                    state.folder ? `f:${state.folder}` : state.account ? `a:${state.account}` : (state.box ?? "focus")
                  }
                  onChange={(e) => {
                    const v = e.target.value;
                    if (v.startsWith("f:")) go({ folder: v.slice(2), box: null, account: null });
                    else if (v.startsWith("a:")) go({ account: Number(v.slice(2)), box: "everything", folder: null });
                    else go({ box: v, folder: null, account: null });
                  }}
                >
                  <optgroup label="Boxes">
                    {counts.boxes.map((b) => (
                      <option key={b.key} value={b.key}>
                        {b.count ? `${b.name} (${b.count})` : b.name}
                      </option>
                    ))}
                  </optgroup>
                  <optgroup label="Accounts">
                    {counts.accounts.map((a) => (
                      <option key={a.id} value={`a:${a.id}`}>
                        {a.unread ? `${a.label} (${a.unread})` : a.label}
                      </option>
                    ))}
                  </optgroup>
                  <optgroup label="Folders">
                    {FOLDERS.map((f) => (
                      <option key={f.key} value={`f:${f.key}`}>
                        {f.label}
                      </option>
                    ))}
                  </optgroup>
                </select>
              )}
              <span className="text-muted num hidden shrink-0 font-mono text-[12px] @sm:inline" title={subtitleTitle}>
                {subtitle}
              </span>
              {sortSelect}
            </div>
            <div
              role="group"
              aria-label="Filters"
              className="flex min-w-0 flex-nowrap items-center gap-1.5 overflow-x-auto [scrollbar-width:none]"
            >
              <Pill active={state.unread} onClick={() => go({ unread: !state.unread })}>
                Unread
              </Pill>
              <Pill active={state.toMe} onClick={() => go({ toMe: !state.toMe })}>
                To me
              </Pill>
              <Pill active={state.attachments} onClick={() => go({ attachments: !state.attachments })}>
                Attachments
              </Pill>
              <Pill active={state.vip} onClick={() => go({ vip: !state.vip })}>
                VIP
              </Pill>
            </div>
          </div>
          <VirtualRows
            key={listKey}
            rows={rows}
            total={list.total}
            selected={threadId}
            accounts={counts.accounts}
            tz={tz}
            onOpen={open}
            onEnd={loadMore}
          />
        </section>

        {thread && threadId ? (
          <div className="bg-card flex min-h-0 min-w-0 flex-[2_1_480px] flex-col">
            <button
              type="button"
              className="text-muted hover:text-text hover:bg-card-hover border-line inline-flex h-10 w-full shrink-0 cursor-pointer items-center gap-1 border-b px-4 text-[13px] transition-colors duration-150 md:hidden"
              onClick={closeThread}
            >
              <svg
                width="14"
                height="14"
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
              Back to list
            </button>
            <ThreadView
              key={thread.thread.id}
              ref={threadRef}
              data={thread}
              accounts={accounts}
              mine={mine}
              tz={tz}
              undoSeconds={undoSeconds}
              replyFromReceiving={replyFromReceiving}
              onArchived={onArchived}
              folder={state.folder}
              unread={openUnread}
              onToggleUnread={toggleUnread}
              ai={ai}
            />
          </div>
        ) : (
          <Waiting
            loading={!!threadId}
            rows={rows}
            title={state.q ? "Search results" : list.title}
            mode={state.q ? "search" : state.folder ? "folder" : "box"}
            emptyText={state.folder ? EMPTY_TEXT[state.folder] : undefined}
            unread={activeBox && activeBox.key !== "everything" && activeBox.key !== "waiting" ? activeBox.count : null}
            total={list.total}
            tz={tz}
            onOpen={open}
          />
        )}
      </div>
    </Panels>
  );
}

function BoxLink({
  href,
  active,
  icon,
  label,
  title,
  count,
  countTitle,
  warn,
  dim,
}: {
  href: string;
  active: boolean;
  icon?: React.ReactNode;
  label: string;
  title?: string;
  count?: number;
  countTitle?: string;
  warn?: boolean;
  dim?: boolean;
}) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      title={title ?? label}
      className={cn(
        "rounded-inner flex h-9 items-center gap-2.5 px-2.5 text-[13px] no-underline transition-colors duration-150",
        active
          ? "bg-accent-soft text-text font-medium"
          : dim
            ? "text-faint hover:bg-card-hover hover:text-text"
            : "text-text-soft hover:bg-card-hover hover:text-text",
      )}
    >
      {icon && <span className="grid w-[18px] shrink-0 place-items-center">{icon}</span>}
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {warn && (
        <span className="text-bad text-[12px] font-medium" title="Needs attention: open mail settings">
          Check
        </span>
      )}
      {count != null && count > 0 && (
        <span
          className={cn("num font-mono text-[12px]", active ? "text-accent-text" : "text-muted")}
          title={countTitle}
        >
          {count}
        </span>
      )}
    </Link>
  );
}

/** Rows with these tags say nothing new in a personal inbox, so the list leaves them out. */
const QUIET_TAGS = new Set(["To me", "CC", "Sent"]);

function Paperclip() {
  return (
    <svg
      width="13"
      height="13"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M21 11.5l-8.6 8.6a5 5 0 01-7.1-7.1l8.6-8.6a3.3 3.3 0 014.7 4.7l-8.6 8.6a1.7 1.7 0 01-2.4-2.4l7.9-7.9" />
    </svg>
  );
}

function Flag() {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M5 21V4M5 4h11l-2 4 2 4H5" />
    </svg>
  );
}

/** Key cap (spec § 5): mono 11px, 4px, 1px border-strong edge on an inner well. */
const KEY =
  "rounded-chip border-border-strong bg-inner text-text-soft inline-grid h-5 min-w-5 place-items-center border px-1 font-mono text-[11px]";

/**
 * Reading pane when no thread is open (VITA-147): what is waiting in this box, newest unread
 * first, each one click away. The keyboard hint is a footnote, never the only content.
 */
function Waiting({
  loading,
  rows,
  title,
  mode,
  emptyText,
  unread,
  total,
  tz,
  onOpen,
}: {
  loading: boolean;
  rows: MailRow[];
  title: string;
  /** Folders (Sent, Archive, …) and search have no "unread" headline (MAIL-19, MAIL-20). */
  mode: "box" | "folder" | "search";
  emptyText?: string;
  unread: number | null;
  total: number;
  tz: string;
  onOpen: (id: number) => void;
}) {
  const [now] = useState(() => new Date());
  const unreadRows = mode === "box" ? rows.filter((r) => r.unread > 0) : [];
  const unreadCount = mode === "box" ? (unread ?? unreadRows.length) : 0;
  const n = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`;
  const totalLine = mode === "search" ? n(total, "result", "results") : n(total, "thread", "threads");
  const pick = (unreadRows.length ? unreadRows : rows).slice(0, 5);
  const flagged = rows.filter((r) => r.flagged).length;

  return (
    <section
      aria-label="Reading pane"
      className="bg-card hidden min-h-0 min-w-0 flex-[2_1_480px] flex-col overflow-y-auto overscroll-contain px-6 py-6 md:flex"
    >
      {loading ? (
        <p className="text-muted m-auto text-sm">Loading…</p>
      ) : !rows.length ? (
        <p className="text-muted m-auto text-sm">
          {mode === "search"
            ? "No mail matches this search."
            : (emptyText ?? `Nothing in ${title}. New mail shows up here as it arrives.`)}
        </p>
      ) : (
        <div className="flex max-w-[560px] flex-col gap-6">
          <div className="flex flex-col gap-1.5">
            <span className="tile-title">{title}</span>
            <p className="font-display m-0 text-[28px] leading-[1.15] font-medium tracking-[-0.02em]">
              {mode !== "box" ? (
                totalLine
              ) : unreadCount ? (
                <>
                  <span className="num font-mono font-normal tracking-[-0.04em]">{unreadCount}</span> unread{" "}
                  {unreadCount === 1 ? "thread" : "threads"}
                </>
              ) : (
                "All caught up"
              )}
            </p>
            {mode === "box" && (
              <p className="text-muted m-0 text-[13px]">
                {unreadCount
                  ? flagged
                    ? `${flagged} flagged in this list`
                    : `${totalLine} in this box`
                  : `Nothing unread. ${totalLine} in this box.`}
              </p>
            )}
          </div>
          <div className="flex flex-col gap-1">
            <span className="text-muted text-[12px]">
              {unreadRows.length ? "Start with" : mode === "search" ? "Top results" : "Latest"}
            </span>
            {pick.map((r) => (
              <button
                key={r.threadId}
                type="button"
                onClick={() => onOpen(r.threadId)}
                className="hover:bg-card-hover rounded-inner -mx-3 flex min-w-0 cursor-pointer items-baseline gap-3 px-3 py-2.5 text-left transition-colors duration-150"
              >
                <span
                  className={cn(
                    "w-[140px] shrink-0 truncate text-sm",
                    r.unread > 0 ? "text-text font-medium" : "text-text-soft",
                  )}
                  title={r.fromName || r.fromAddress}
                >
                  {r.fromMe ? `To ${r.to[0]?.name || r.to[0]?.address || "…"}` : r.fromName || r.fromAddress}
                </span>
                <span
                  className={cn(
                    "min-w-0 flex-1 truncate text-[13px]",
                    r.unread > 0 ? "text-text font-medium" : "text-muted",
                  )}
                  title={r.subject}
                >
                  {r.subject || "(no subject)"}
                </span>
                <span className="text-muted num shrink-0 text-right font-mono text-[12px]">
                  {shortTime(r.date, tz, now)}
                </span>
              </button>
            ))}
          </div>
          <p className="text-faint m-0 text-[12px] leading-[1.9]">
            Keys: <kbd className={KEY}>J</kbd> and <kbd className={KEY}>K</kbd> move, <kbd className={KEY}>E</kbd>{" "}
            archives, <kbd className={KEY}>C</kbd> composes, <kbd className={KEY}>/</kbd> searches.
          </p>
        </div>
      )}
    </section>
  );
}

/** Fixed-height windowed list: only visible rows are in the DOM (2 000+ rows stay smooth). */
function VirtualRows({
  rows,
  total,
  selected,
  accounts,
  tz,
  onOpen,
  onEnd,
}: {
  rows: MailRow[];
  total: number;
  selected: number | null;
  accounts: Counts["accounts"];
  tz: string;
  onOpen: (id: number) => void;
  onEnd: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(0);
  const [height, setHeight] = useState(800);
  const accMap = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts]);
  const [now] = useState(() => new Date());

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setHeight(el.clientHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const start = Math.max(0, Math.floor(top / ROW) - 6);
  const end = Math.min(rows.length, Math.ceil((top + height) / ROW) + 6);

  useEffect(() => {
    if (end >= rows.length - 8 && rows.length < total) onEnd();
  }, [end, rows.length, total, onEnd]);

  if (!rows.length)
    return (
      <div className="text-muted flex flex-1 items-center justify-center p-8 text-sm md:hidden">No mail here.</div>
    );

  return (
    <div
      ref={ref}
      role="listbox"
      aria-label="Threads"
      tabIndex={0}
      onScroll={(e) => setTop(e.currentTarget.scrollTop)}
      className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
    >
      <div style={{ height: rows.length * ROW + (rows.length < total ? ROW : 0), position: "relative" }}>
        {rows.slice(start, end).map((r, i) => {
          const acc = accMap.get(r.accountId);
          const unread = r.unread > 0;
          const sel = r.threadId === selected;
          const tag = r.tag && !QUIET_TAGS.has(r.tag) ? r.tag.replace(/^✦\s*/, "") : null;
          return (
            <div
              key={r.threadId}
              id={`mail-row-${r.threadId}`}
              role="option"
              aria-selected={sel}
              tabIndex={-1}
              // Rows never take focus, so J/K never leave a focus ring on an old row (MAIL-11).
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onOpen(r.threadId)}
              className={cn(
                "border-line absolute right-0 left-0 flex cursor-pointer gap-3 overflow-hidden border-b px-4 py-3 transition-colors duration-150",
                // Spine: amber = unread (needs you), border-strong = the open row.
                "before:absolute before:inset-y-0 before:left-0 before:w-0.5",
                sel ? "bg-card-hover" : "hover:bg-card-hover",
                unread ? "before:bg-accent" : sel && "before:bg-border-strong",
              )}
              style={{ top: (start + i) * ROW, height: ROW }}
            >
              {unread && <span className="sr-only">Unread</span>}
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={cn("min-w-0 truncate", unread ? "text-text font-medium" : "text-text-soft font-normal")}
                  >
                    {r.fromMe ? `To: ${r.to[0]?.name || r.to[0]?.address || "…"}` : r.fromName || r.fromAddress}
                    {r.count > 1 && (
                      <span
                        className="text-muted num ml-1.5 font-mono text-[12px] font-normal"
                        title={`${r.count} messages`}
                      >
                        {r.count}
                      </span>
                    )}
                  </span>
                  <span className="text-muted flex shrink-0 items-center gap-2">
                    {r.flagged && (
                      <span className="text-accent-text" title="Flagged">
                        <Flag />
                        <span className="sr-only">Flagged</span>
                      </span>
                    )}
                    {r.hasAttachments && (
                      <span title="Has attachments">
                        <Paperclip />
                        <span className="sr-only">Has attachments</span>
                      </span>
                    )}
                    {acc && (
                      <span
                        className="inline-flex"
                        title={acc.label === acc.address ? acc.address : `${acc.label} (${acc.address})`}
                      >
                        <Dot color={acc.color} size={7} />
                        <span className="sr-only">Account: {acc.label}</span>
                      </span>
                    )}
                    <span className={cn("num text-right font-mono text-[12px]", unread && "text-text")}>
                      {shortTime(r.date, tz, now)}
                    </span>
                  </span>
                </div>
                <div className="flex min-w-0 items-center gap-2">
                  <span
                    className={cn(
                      "min-w-0 flex-1 truncate text-[13px]",
                      unread ? "text-text font-medium" : "text-muted",
                    )}
                    title={r.subject}
                  >
                    {r.subject || "(no subject)"}
                  </span>
                  {tag && (
                    <Tag ai={r.tagAi} className="shrink-0">
                      {tag}
                    </Tag>
                  )}
                </div>
                <span className={cn("truncate text-[12px]", unread ? "text-muted" : "text-faint")}>{r.snippet}</span>
              </div>
            </div>
          );
        })}
        {rows.length < total && (
          <div
            className="text-muted absolute right-0 left-0 text-center text-[12px]"
            style={{ top: rows.length * ROW + 30 }}
          >
            Loading more…
          </div>
        )}
      </div>
    </div>
  );
}
