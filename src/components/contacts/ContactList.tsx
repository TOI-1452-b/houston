"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { syncContactsAction } from "@/app/(app)/mail/contacts/actions";
import type { ContactFilter, ContactRow } from "@/server/contacts/service";
import { cn } from "@/lib/cn";
import { Avatar, Pill, SoftButton } from "@/components/mail/bits";
import { shortTime } from "@/components/mail/format";

const FILTERS: { value: ContactFilter; label: string }[] = [
  { value: "people", label: "People" },
  { value: "correspondents", label: "I wrote to" },
  { value: "addressbook", label: "Address book" },
  { value: "assigned", label: "In a project" },
  { value: "all", label: "All senders" },
];

export function contactsHref(p: { filter?: ContactFilter; q?: string | null; contact?: number | null }) {
  const sp = new URLSearchParams();
  if (p.filter && p.filter !== "people") sp.set("filter", p.filter);
  if (p.q) sp.set("q", p.q);
  if (p.contact) sp.set("contact", String(p.contact));
  return `/mail/contacts${sp.size ? `?${sp}` : ""}`;
}

/** Left column of Mail › Contacts: search, filter pills, sync, one row per contact. */
export function ContactList({
  rows,
  total,
  filter,
  q,
  selected,
  lastSyncAt,
  tz,
}: {
  rows: ContactRow[];
  total: number;
  filter: ContactFilter;
  q: string | null;
  selected: number | null;
  lastSyncAt: string | null;
  tz: string;
}) {
  const router = useRouter();
  const [text, setText] = useState(q ?? "");
  const [now] = useState(() => new Date());
  const [syncing, startSync] = useTransition();
  const [error, setError] = useState<string | null>(null);

  // Search as you type (debounced), kept in the URL.
  useEffect(() => {
    if ((q ?? "") === text.trim()) return;
    const t = setTimeout(() => router.replace(contactsHref({ filter, q: text.trim() || null, contact: selected })), 300);
    return () => clearTimeout(t);
  }, [text, q, filter, selected, router]);

  const sync = () =>
    startSync(async () => {
      setError(null);
      const r = await syncContactsAction();
      if (!r.ok) setError(r.error);
    });

  return (
    <aside
      aria-label="Contacts"
      className={cn(
        "bg-card min-h-0 min-w-[260px] flex-col",
        selected ? "hidden md:flex md:flex-[0_1_360px]" : "flex flex-1 md:flex-[0_1_360px]",
      )}
    >
      <div className="border-line flex flex-col gap-2.5 border-b px-4 pt-4 pb-3">
        <label className="bg-inner border-border hover:border-border-strong focus-within:border-focus rounded-inner text-muted flex h-9 items-center gap-2 border px-3 transition-colors duration-150">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <path d="M20 20l-4-4" />
          </svg>
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Search name, address, company"
            aria-label="Search contacts"
            type="search"
            className="text-text placeholder:text-faint min-w-0 flex-1 bg-transparent text-[14px] outline-none [&::-webkit-search-cancel-button]:appearance-none"
          />
        </label>
        <div className="flex flex-wrap gap-1.5">
          {FILTERS.map((f) => (
            <Pill key={f.value} active={filter === f.value} onClick={() => router.push(contactsHref({ filter: f.value, q, contact: selected }))}>
              {f.label}
            </Pill>
          ))}
        </div>
        <div className="text-muted flex items-center justify-between gap-2 text-[12px]">
          <span className="num truncate" aria-live="polite">
            {error ? <span className="text-bad">{error}</span> : syncing ? "Syncing…" : lastSyncAt ? `${total} contacts, synced ${shortTime(lastSyncAt, tz, now)}` : `${total} contacts, not synced yet`}
          </span>
          <SoftButton onClick={sync} disabled={syncing} aria-busy={syncing || undefined} className="h-7 px-2.5 text-[12px]">
            Sync now
          </SoftButton>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain" tabIndex={0} aria-label="Contact list">
        {rows.length === 0 && (
          <div className="text-muted p-6 text-sm">{q ? "No contacts match." : "No contacts here yet. They appear as mail syncs."}</div>
        )}
        {rows.map((c) => {
          const sel = c.id === selected;
          const name = c.name || c.primaryAddress;
          const sub = [c.company, c.addresses.length > 1 ? `${c.primaryAddress} +${c.addresses.length - 1}` : c.primaryAddress].filter(Boolean).join(", ");
          return (
            <Link
              key={c.id}
              href={contactsHref({ filter, q, contact: c.id })}
              aria-current={sel ? "page" : undefined}
              className={cn(
                "text-text border-line relative flex items-center gap-3 border-b px-4 py-2.5 no-underline transition-colors duration-150",
                "before:absolute before:inset-y-0 before:left-0 before:w-0.5",
                sel ? "bg-card-hover before:bg-accent" : "hover:bg-card-hover",
              )}
            >
              <Avatar name={name} color={c.avatarColor} size={36} />
              <div className="flex min-w-0 flex-1 flex-col">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="truncate text-[14px] font-medium">{name}</span>
                  {c.lastSeenAt && <span className="text-faint num shrink-0 text-right font-mono text-[12px]">{shortTime(c.lastSeenAt, tz, now)}</span>}
                </div>
                <span className="text-muted truncate text-[12px]">{sub}</span>
                {c.projects.length > 0 && (
                  <span className="text-text-soft mt-0.5 truncate text-[12px]">{c.projects.map((p) => p.name).join(", ")}</span>
                )}
              </div>
            </Link>
          );
        })}
        {total > rows.length && <div className="text-muted num px-4 py-3 text-[12px]">Showing {rows.length} of {total}. Search to narrow down.</div>}
      </div>
    </aside>
  );
}
