"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { ScrollArea } from "@/components/ui/layout";
import { EmptyState } from "@/components/ui/primitives";
import { cn } from "@/lib/cn";
import type { ReminderView } from "@/server/reminders/service";
import { createBlankReminder } from "@/app/(app)/reminders/actions";

import { FILTERS, type Filter } from "./filters";

const CH: Record<string, string> = { whatsapp: "WA", telegram: "TG", mail: "Mail" };
const GROUPS = [
  { id: "overdue", name: "Overdue" },
  { id: "today", name: "Today" },
  { id: "upcoming", name: "Upcoming" },
  { id: "done", name: "Done" },
] as const;

function matches(r: ReminderView, f: Filter) {
  switch (f) {
    case "All":
      return true;
    case "Today":
      return r.group === "today" || r.group === "overdue";
    case "Recurring":
      return !!r.rrule;
    case "WhatsApp":
      return r.channels.includes("whatsapp");
    case "Telegram":
      return r.channels.includes("telegram");
    case "Mail":
      return r.channels.includes("mail");
  }
}

export function ReminderList({ items, selectedId, filter }: { items: ReminderView[]; selectedId: number | null; filter: Filter }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const q = filter === "All" ? "" : `?f=${filter}`;
  const visible = items.filter((r) => matches(r, filter));
  const newReminder = () =>
    start(async () => {
      const r = await createBlankReminder();
      if (r.ok && r.data) router.push(`/reminders/${r.data.id}${q}`, { scroll: false });
    });

  return (
    <>
      <div className="flex shrink-0 flex-wrap items-center gap-1.5 pb-3">
        {FILTERS.map((f) => (
          <Link
            key={f}
            href={`${selectedId ? `/reminders/${selectedId}` : "/reminders"}${f === "All" ? "" : `?f=${f}`}`}
            scroll={false}
            replace
            aria-current={f === filter ? "true" : undefined}
            className={cn(
              "rounded-full px-3 py-[5px] text-xs whitespace-nowrap no-underline transition-colors",
              f === filter ? "bg-text text-ground" : "bg-chip text-[#C9C6BE] hover:bg-[#2A2A28]",
            )}
          >
            {f}
          </Link>
        ))}
        <button
          onClick={newReminder}
          disabled={pending}
          className="text-muted hover:text-text ml-auto cursor-pointer rounded-full px-3 py-[5px] font-mono text-[11px] tracking-[0.08em] uppercase disabled:opacity-50"
        >
          + New
        </button>
      </div>
      <ScrollArea maxHeight={560} label="Reminders list" className="-mx-3 flex flex-col">
        {visible.length === 0 && <EmptyState className="px-3" text="No reminders here. Use the quick-add field above." />}
        {GROUPS.map((g) => {
          let rows = visible.filter((r) => r.group === g.id);
          if (g.id === "done") rows = rows.sort((a, b) => (b.lastDoneAt ?? "").localeCompare(a.lastDoneAt ?? "")).slice(0, 15);
          if (!rows.length) return null;
          return (
            <div key={g.id} className="flex flex-col">
              <span className={cn("lbl px-3 pt-3 pb-1", g.id === "overdue" && "text-accent")}>{g.name}</span>
              {rows.map((r) => (
                <Link
                  key={r.id}
                  href={`/reminders/${r.id}${q}`}
                  scroll={false}
                  aria-current={r.id === selectedId ? "true" : undefined}
                  className={cn(
                    "text-text flex items-start gap-3 rounded-2xl p-3 no-underline transition-colors",
                    r.id === selectedId ? "bg-chip" : "hover:bg-[#1C1C1B]",
                  )}
                >
                  <span
                    className={cn(
                      "mt-1.5 h-3 w-3 shrink-0 rounded-full border-2",
                      r.group === "overdue" ? "border-accent" : r.group === "done" ? "border-ok bg-ok" : "border-faint",
                    )}
                  />
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className={cn("truncate text-sm", r.group === "done" && "text-muted line-through")}>{r.title}</span>
                    <span className="text-muted flex flex-wrap gap-x-2.5 text-xs">
                      <span className={cn("font-mono", r.group === "overdue" && "text-accent")}>
                        {r.whenText}
                        {r.late ? ` · ${r.late}` : ""}
                      </span>
                      <span>{r.repeatText}</span>
                      {r.link && <span>{r.link.label}</span>}
                      {r.paused && <span className="text-accent">paused</span>}
                      {r.snoozed && <span>snoozed</span>}
                    </span>
                  </span>
                  <span className="text-faint flex shrink-0 flex-col items-end gap-1 pt-0.5 font-mono text-[11px]">
                    {r.channels.map((c) => CH[c]).join(" · ") || "—"}
                    {r.channelWarning && r.group !== "done" && (
                      <span className="text-accent" title={r.channelWarning}>
                        ! channel off
                      </span>
                    )}
                  </span>
                </Link>
              ))}
            </div>
          );
        })}
      </ScrollArea>
    </>
  );
}
