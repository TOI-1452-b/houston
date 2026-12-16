"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { ConvRow } from "@/server/mail/conversations";
import { cn } from "@/lib/cn";
import { Avatar, Pill } from "./bits";
import { shortTime } from "./format";
import { chatSearch, type ChatFilters } from "./chat-params";

/** Left column of the chat view (VITA-129): one row per person / group. */
export function ChatList({
  rows,
  filters,
  selected,
  accountColors,
  tz,
}: {
  rows: ConvRow[];
  filters: ChatFilters;
  selected: number | null;
  accountColors: Record<number, string>;
  tz: string;
}) {
  const router = useRouter();
  const [q, setQ] = useState(filters.q ?? "");
  const [now] = useState(() => new Date());
  const base = selected ? `/mail/chat/${selected}` : "/mail/chat";
  const go = (patch: Partial<ChatFilters>) => router.push(`${base}${chatSearch({ ...filters, ...patch })}`);

  // Search as you type (debounced), kept in the URL.
  useEffect(() => {
    if ((filters.q ?? "") === q.trim()) return;
    const t = setTimeout(() => router.replace(`${base}${chatSearch({ ...filters, q: q.trim() || null })}`), 300);
    return () => clearTimeout(t);
  }, [q, filters, base, router]);

  const qs = chatSearch(filters);
  return (
    <aside
      aria-label="Conversations"
      className={cn(
        "bg-card min-h-0 min-w-[260px] flex-[0_1_340px] flex-col",
        selected ? "hidden md:flex" : "flex flex-1 md:flex-[0_1_340px]",
      )}
    >
      <div className="border-line flex flex-col gap-2.5 border-b px-4 pt-4 pb-3">
        <label className="bg-inner border-border hover:border-border-strong focus-within:border-focus rounded-inner text-muted flex h-9 items-center gap-2 border px-3 transition-colors duration-150">
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <circle cx="11" cy="11" r="7" />
            <path d="M20 20l-4-4" />
          </svg>
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search people and chats"
            aria-label="Search chats"
            className="text-text placeholder:text-faint min-w-0 flex-1 bg-transparent text-[14px] outline-none"
          />
        </label>
        <div className="flex flex-wrap gap-1.5">
          <Pill active={filters.people} onClick={() => go({ people: !filters.people })}>
            People only
          </Pill>
          <Pill active={filters.unread} onClick={() => go({ unread: !filters.unread })}>
            Unread
          </Pill>
          <Pill active={filters.waiting} onClick={() => go({ waiting: !filters.waiting })}>
            Waiting on me
          </Pill>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain" tabIndex={0} aria-label="Chats">
        {rows.length === 0 && <div className="text-muted p-6 text-sm">No chats match.</div>}
        {rows.map((c) => {
          const sel = c.id === selected;
          return (
            <Link
              key={c.id}
              href={`/mail/chat/${c.id}${qs}`}
              aria-current={sel ? "page" : undefined}
              className={cn(
                "text-text border-line relative flex gap-3 border-b px-4 py-3 no-underline transition-colors duration-150",
                "before:absolute before:inset-y-0 before:left-0 before:w-0.5",
                sel ? "bg-card-hover" : "hover:bg-card-hover",
                c.unread > 0 ? "before:bg-accent" : sel && "before:bg-border-strong",
              )}
            >
              {c.kind === "group" && c.participants.length > 1 ? (
                <span className="relative h-10 w-10 shrink-0" aria-hidden="true">
                  <span className="absolute top-0 left-0">
                    <Avatar name={c.participants[0].name} color={c.participants[0].color} size={28} />
                  </span>
                  <span className="absolute right-0 bottom-0">
                    <Avatar
                      name={c.participants[1].name}
                      color={c.participants[1].color}
                      size={28}
                      className="outline-card outline-2"
                    />
                  </span>
                  <span
                    className="outline-card absolute -right-px -bottom-px h-2 w-2 rounded-xs outline-2"
                    style={{ background: accountColors[c.accountId] }}
                  />
                </span>
              ) : (
                <Avatar name={c.title} color={c.avatarColor} size={40} accountColor={accountColors[c.accountId]} />
              )}
              <div className="flex min-w-0 flex-1 flex-col">
                <div className="flex justify-between gap-2">
                  <span className={cn("truncate", c.unread > 0 ? "font-medium" : "text-text-soft font-normal")}>
                    {c.pinned && (
                      <span className="text-muted mr-1.5 inline-block align-[-1px]" title="Pinned">
                        <svg
                          width="11"
                          height="11"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          aria-hidden="true"
                        >
                          <path d="M9 4h6l-1 6 4 4H6l4-4-1-6zM12 14v6" />
                        </svg>
                        <span className="sr-only">Pinned</span>
                      </span>
                    )}
                    {c.title}
                  </span>
                  <span className={cn("num shrink-0 text-right font-mono text-[12px]", c.unread > 0 ? "text-text" : "text-muted")}>
                    {shortTime(c.lastAt, tz, now)}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className={cn("truncate text-[13px]", c.unread > 0 ? "text-text" : "text-muted")}>
                    {c.lastText}
                  </span>
                  {c.unread > 0 && (
                    <span className="rounded-chip bg-accent-soft border-accent/45 text-accent-text num grid h-[18px] min-w-[18px] place-items-center border px-1 font-mono text-[11px]">
                      {c.unread}
                    </span>
                  )}
                </div>
              </div>
            </Link>
          );
        })}
      </div>
    </aside>
  );
}
