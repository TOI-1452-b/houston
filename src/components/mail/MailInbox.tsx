"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { setThreadsSeen } from "@/app/(app)/mail/actions";
import type { BoxCount, MailRow, MailSort, ThreadView as ThreadData } from "@/server/mail/list";
import { cn } from "@/lib/cn";
import { Dot, Pill, selectClass, Tag } from "./bits";
import type { ComposeAccount } from "./ComposePanel";
import { openCompose, toast } from "./events";
import { shortTime } from "./format";
import { ThreadView, type ThreadHandle } from "./ThreadView";
import { toSearch, type InboxState } from "./inbox-params";

type Counts = {
  boxes: BoxCount[];
  accounts: { id: number; label: string; address: string; color: string; unread: number; status: string; provider: string }[];
  drafts: number;
  personalFilter: boolean;
};

const ROW = 106;
const PAGE = 60;
const FOLDERS = [
  { key: "sent", label: "Sent" },
  { key: "drafts", label: "Drafts" },
  { key: "archive", label: "Archive" },
  { key: "spam", label: "Spam" },
];
const SORTS: { key: MailSort; label: string }[] = [
  { key: "newest", label: "Newest first" },
  { key: "oldest_unanswered", label: "Oldest unanswered" },
  { key: "importance", label: "Importance ✦" },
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
    const keep = rowState.key === listKey ? rowState.rows.slice(list.rows.length).filter((r) => !list.rows.some((x) => x.threadId === r.threadId)) : [];
    setRowState({ key: listKey, src: list.rows, rows: [...list.rows, ...keep] });
  }
  const rows = rowState.rows;
  const setRows = useCallback((fn: (rs: MailRow[]) => MailRow[]) => setRowState((s) => ({ ...s, rows: fn(s.rows) })), []);

  // The open thread follows the URL (pushState keeps useSearchParams in sync, so back works).
  const threadId = Number(params.get("thread")) || null;
  const [fetched, setFetched] = useState<ThreadData | null>(null);
  const thread = initialThread?.thread.id === threadId ? initialThread : fetched?.thread.id === threadId ? fetched : null;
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

  // Keyboard (VITA-128): J/K, E, R, A, F, C, /, U, G then I/S/D.
  useEffect(() => {
    let g = false;
    let gTimer: ReturnType<typeof setTimeout> | undefined;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (t && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName))) return;
      if (document.querySelector('[aria-label="Compose"]')?.contains(t)) return;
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
        document.getElementById("mail-search")?.focus();
        return;
      }
      if (k === "c") {
        e.preventDefault();
        openCompose();
        return;
      }
      if (!threadId) return;
      if (k === "e") threadRef.current?.archive();
      else if (k === "r") {
        e.preventDefault();
        threadRef.current?.focusReply();
      } else if (k === "a") threadRef.current?.reply(true);
      else if (k === "f") threadRef.current?.forward();
      else if (k === "u") {
        const row = rows.find((r) => r.threadId === threadId);
        const unread = !(row && row.unread > 0);
        setRows((rs) => rs.map((r) => (r.threadId === threadId ? { ...r, unread: unread ? 1 : 0 } : r)));
        void setThreadsSeen([threadId], !unread).then((r) => !r.ok && toast({ text: r.error, error: true }));
        toast({ text: unread ? "Marked unread" : "Marked read", ms: 1500 });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      clearTimeout(gTimer);
    };
  });

  const onArchived = () => {
    const idx = selectedIndex;
    const nextRow = rows[idx + 1] ?? rows[idx - 1];
    setRows((rs) => rs.filter((r) => r.threadId !== threadId));
    if (nextRow) open(nextRow.threadId);
    else closeThread();
  };

  const unreadTotal = rows.reduce((n, r) => n + (r.unread > 0 ? 1 : 0), 0);
  const isFocus = state.box === "focus" || (!state.box && !state.folder && !state.account && !state.q);
  const subtitle = state.q
    ? `${list.total} results`
    : `${list.total} ${list.total === 1 ? "thread" : "threads"}${isFocus && counts.personalFilter ? ` · ${unreadTotal} unread · to me personally` : ""}`;

  return (
    <div className="flex h-full min-h-[560px] gap-3 px-[clamp(12px,3vw,40px)] pt-4 pb-5">
      <aside aria-label="Boxes" className={cn("bg-card border-border hidden min-h-0 w-[236px] shrink-0 flex-col gap-0.5 overflow-y-auto overscroll-contain rounded-3xl border px-2.5 py-4 lg:flex")}>
        <span className="lbl px-2.5 py-1.5">Smart boxes</span>
        {counts.boxes.map((b) => {
          const active = !state.q && !state.folder && !state.account && (state.box ?? "focus") === b.key;
          return (
            <BoxLink key={b.key} href={`/mail?${toSearch({ box: b.key })}`} active={active} icon={b.icon} label={b.name} count={b.count} />
          );
        })}
        <span className="lbl px-2.5 pt-4 pb-1.5">Accounts</span>
        {counts.accounts.map((a) => (
          <BoxLink
            key={a.id}
            href={`/mail?${toSearch({ account: a.id, box: "everything" })}`}
            active={state.account === a.id && !state.folder}
            icon={<Dot color={a.color} />}
            label={a.address}
            count={a.unread}
            warn={a.status === "error" || a.status === "needs_auth"}
          />
        ))}
        <Link href="/mail/settings#mailboxes" className="text-muted hover:bg-card-hover hover:text-text flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-sm no-underline">
          + Connect mailbox
        </Link>
        <span className="lbl px-2.5 pt-4 pb-1.5">Folders</span>
        {FOLDERS.map((f) => (
          <BoxLink key={f.key} href={`/mail?${toSearch({ folder: f.key })}`} active={state.folder === f.key} label={f.label} count={f.key === "drafts" ? counts.drafts : undefined} />
        ))}
      </aside>

      <section aria-label="Message list" className={cn("bg-card border-border min-h-0 min-w-[280px] flex-[1_1_380px] flex-col rounded-3xl border md:max-w-[460px]", threadId ? "hidden md:flex" : "flex")}>
        <div className="border-border flex flex-col gap-2.5 border-b px-4 pt-4 pb-2.5">
          <div className="flex flex-wrap items-baseline justify-between gap-x-2">
            <h1 className="min-w-0 truncate text-[17px] font-medium">{state.q ? `Search: ${state.q}` : list.title}</h1>
            <span className="text-muted min-w-0 truncate font-mono text-[11px]">{subtitle}</span>
          </div>
          <select
            aria-label="Box"
            className={cn(selectClass, "lg:hidden")}
            value={state.folder ? `f:${state.folder}` : (state.box ?? "focus")}
            onChange={(e) => (e.target.value.startsWith("f:") ? go({ folder: e.target.value.slice(2), box: null, account: null }) : go({ box: e.target.value, folder: null, account: null }))}
          >
            {counts.boxes.map((b) => (
              <option key={b.key} value={b.key}>
                {b.name} ({b.count})
              </option>
            ))}
            {FOLDERS.map((f) => (
              <option key={f.key} value={`f:${f.key}`}>
                {f.label}
              </option>
            ))}
          </select>
          <div className="flex flex-wrap items-center gap-1.5">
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
            <select aria-label="Sort" className={cn(selectClass, "ml-auto")} value={state.sort ?? defaultSort} onChange={(e) => go({ sort: e.target.value as MailSort })}>
              {SORTS.map((s) => (
                <option key={s.key} value={s.key}>
                  {s.label}
                </option>
              ))}
            </select>
          </div>
        </div>
        <VirtualRows key={listKey} rows={rows} total={list.total} selected={threadId} accounts={counts.accounts} tz={tz} onOpen={open} onEnd={loadMore} />
      </section>

      {thread && threadId ? (
        <div className="flex min-h-0 min-w-0 flex-[2_1_480px] flex-col gap-2">
          <button
            type="button"
            className="text-muted hover:text-text w-fit cursor-pointer font-mono text-[11px] md:hidden"
            onClick={closeThread}
          >
            ← Back to list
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
            ai={ai}
          />
        </div>
      ) : (
        <div className="bg-card border-border text-muted hidden min-w-0 flex-[2_1_480px] flex-col items-center justify-center gap-2 rounded-3xl border text-sm md:flex">
          {threadId ? "Loading…" : rows.length ? "Pick a conversation. J / K to move, E to archive, C to compose." : "Nothing here."}
        </div>
      )}
    </div>
  );
}

function BoxLink({ href, active, icon, label, count, warn }: { href: string; active: boolean; icon?: React.ReactNode; label: string; count?: number; warn?: boolean }) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={cn("flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-sm no-underline", active ? "bg-chip text-text" : "text-[#C9C6BE] hover:bg-card-hover hover:text-text")}
    >
      <span className="grid w-[18px] shrink-0 place-items-center text-center text-[13px]">{icon}</span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {warn && <span className="text-accent font-mono text-[10px]">!</span>}
      {count != null && count > 0 && <span className={cn("font-mono text-[11px]", active ? "text-text" : "text-muted")}>{count}</span>}
    </Link>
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

  if (!rows.length) return <div className="text-muted flex flex-1 items-center justify-center p-8 text-sm">No mail here.</div>;

  return (
    <div
      ref={ref}
      role="listbox"
      aria-label="Threads"
      tabIndex={0}
      onScroll={(e) => setTop(e.currentTarget.scrollTop)}
      className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-2"
    >
      <div style={{ height: rows.length * ROW + (rows.length < total ? ROW : 0), position: "relative" }}>
        {rows.slice(start, end).map((r, i) => {
          const acc = accMap.get(r.accountId);
          const unread = r.unread > 0;
          const sel = r.threadId === selected;
          return (
            <div
              key={r.threadId}
              id={`mail-row-${r.threadId}`}
              role="option"
              aria-selected={sel}
              tabIndex={-1}
              onClick={() => onOpen(r.threadId)}
              className={cn("absolute right-0 left-0 flex cursor-pointer gap-3 overflow-hidden rounded-2xl px-4 py-3.5", sel ? "bg-chip" : "hover:bg-card-hover")}
              style={{ top: (start + i) * ROW, height: ROW - 4 }}
            >
              <span className="w-2 shrink-0 pt-[7px]">
                <span className="block h-2 w-2 rounded-full" style={{ background: unread ? "#EDEBE6" : "transparent" }} />
              </span>
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <div className="flex justify-between gap-2">
                  <span className={cn("truncate", unread ? "font-medium" : "font-normal")}>
                    {r.fromMe ? `To: ${r.to[0]?.name || r.to[0]?.address || "…"}` : r.fromName || r.fromAddress}
                    {r.count > 1 && <span className="text-muted ml-1.5 font-mono text-[11px]">{r.count}</span>}
                  </span>
                  <span className="text-muted shrink-0 font-mono text-[11px]">{shortTime(r.date, tz, now)}</span>
                </div>
                <span className="text-text truncate text-[13px]">{r.subject || "(no subject)"}</span>
                <span className="text-muted truncate text-xs">{r.snippet}</span>
                <div className="mt-1 flex items-center gap-1.5">
                  <Dot color={acc?.color ?? "#555"} size={6} />
                  <span className="text-muted max-w-[120px] truncate font-mono text-[10px]">{acc?.label ?? ""}</span>
                  {r.tag && <Tag ai={r.tagAi}>{r.tag}</Tag>}
                  {r.hasAttachments && <span className="text-muted font-mono text-[10px]">· att</span>}
                  {r.flagged && <span className="text-accent font-mono text-[10px]">· flagged</span>}
                </div>
              </div>
            </div>
          );
        })}
        {rows.length < total && (
          <div className="text-muted absolute right-0 left-0 text-center font-mono text-[11px]" style={{ top: rows.length * ROW + 30 }}>
            Loading more…
          </div>
        )}
      </div>
    </div>
  );
}
