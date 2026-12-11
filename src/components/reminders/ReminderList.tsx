"use client";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState, useTransition } from "react";
import { Check, Plus } from "lucide-react";
import { ScrollArea } from "@/components/ui/layout";
import { EmptyState } from "@/components/ui/primitives";
import { FilterChips } from "@/components/ui/controls";
import { cn } from "@/lib/cn";
import type { ReminderView } from "@/server/reminders/service";
import { createBlankReminder } from "@/app/(app)/reminders/actions";
import { ChannelIcons } from "./ChannelIcon";
import { CHANNEL_FILTERS, readFilters, WHEN_FILTERS, type WhenFilter } from "./filters";
import { usePendingDeletes } from "./undo-delete";
import { requestDetailScroll, requestTitleFocus } from "./detail-scroll";
import { useTimingActions } from "./timing-actions";
import { showNotice } from "./undo-delete";

const GROUPS = [
  { id: "overdue", name: "Overdue" },
  { id: "today", name: "Today" },
  { id: "upcoming", name: "Upcoming" },
  { id: "done", name: "Done" },
] as const;

function matches(r: ReminderView, when: WhenFilter, channel: string) {
  if (channel && !r.channels.includes(channel as ReminderView["channels"][number])) return false;
  switch (when) {
    case "all":
      return true;
    case "today":
      return r.group === "today" || r.group === "overdue";
    case "recurring":
      return !!r.rrule;
  }
}

export function ReminderList({ items, selectedId }: { items: ReminderView[]; selectedId: number | null }) {
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const [pending, start] = useTransition();
  const removed = usePendingDeletes();
  const { when, channel } = readFilters(new URLSearchParams(sp.toString()));
  const keep = new URLSearchParams();
  if (when !== "all") keep.set("f", when);
  if (channel) keep.set("ch", channel);
  const q = keep.size ? `?${keep}` : "";
  const timing = useTimingActions();
  // Rows ticked off here show as done until the refreshed list arrives.
  const [ticking, setTicking] = useState<number[]>([]);
  const tick = async (r: ReminderView) => {
    setTicking((t) => [...t, r.id]);
    const err = await timing.complete(r.id, r.title || "Untitled reminder");
    if (err) showNotice(`Couldn't mark it as done: ${err}`);
    setTicking((t) => t.filter((x) => x !== r.id));
  };

  // Up/Down moves between rows, like a list (Tab still works).
  const onListKey = (e: React.KeyboardEvent<HTMLElement>) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const rows = [...e.currentTarget.querySelectorAll<HTMLAnchorElement>("a[data-row]")];
    const i = rows.indexOf(document.activeElement as HTMLAnchorElement);
    if (i < 0) return;
    e.preventDefault();
    rows[Math.min(rows.length - 1, Math.max(0, i + (e.key === "ArrowDown" ? 1 : -1)))]?.focus();
  };

  const visible = items.filter((r) => !removed.includes(r.id) && matches(r, when, channel));

  const newReminder = () =>
    start(async () => {
      const r = await createBlankReminder();
      if (r.ok && r.data) {
        requestDetailScroll();
        requestTitleFocus();
        router.push(`/reminders/${r.data.id}${q}`, { scroll: false });
      }
    });

  const setChannel = (v: string) => {
    const next = new URLSearchParams(sp.toString());
    if (v) next.set("ch", v);
    else next.delete("ch");
    // Old links put the channel into ?f=; the chip row only knows "when" values.
    if (["whatsapp", "telegram", "mail"].includes((next.get("f") ?? "").toLowerCase())) next.delete("f");
    router.replace(`${pathname}${next.size ? `?${next}` : ""}`, { scroll: false });
  };

  return (
    <>
      <div className="flex shrink-0 flex-wrap items-center gap-2 pb-3">
        <FilterChips
          param="f"
          label="Show"
          options={WHEN_FILTERS.map((o) => ({ ...o }))}
          defaultValue="all"
          className="min-w-0 flex-[1_1_240px]"
        />
        <span className="ml-auto flex shrink-0 items-center gap-1">
          <select
            aria-label="Channel"
            value={channel}
            onChange={(e) => setChannel(e.target.value)}
            className="bg-chip text-text-soft hover:text-text h-8 shrink-0 cursor-pointer rounded-full border-0 px-3 text-xs outline-none"
          >
            {CHANNEL_FILTERS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={newReminder}
            disabled={pending}
            aria-label="New reminder"
            title="New reminder"
            className="text-muted hover:text-text hover:bg-inner grid h-8 w-8 shrink-0 cursor-pointer place-items-center rounded-full disabled:opacity-50"
          >
            <Plus size={16} aria-hidden />
          </button>
        </span>
      </div>
      <ScrollArea label="Reminders list" className="-mx-3 flex flex-col max-lg:max-h-[480px] lg:flex-1">
        <div className="flex flex-col" onKeyDown={onListKey}>
        {visible.length === 0 && (
          <EmptyState
            className="px-3"
            text={
              when === "all" && !channel
                ? "No reminders yet. Type one into the field at the top."
                : "No reminders match this filter."
            }
          />
        )}
        {GROUPS.map((g) => {
          let rows = visible.filter((r) => r.group === g.id);
          if (g.id === "done")
            rows = rows.sort((a, b) => (b.lastDoneAt ?? "").localeCompare(a.lastDoneAt ?? "")).slice(0, 15);
          if (!rows.length) return null;
          return (
            <div key={g.id} className="flex flex-col">
              <span className={cn("lbl px-3 pt-3 pb-1", g.id === "overdue" && "text-accent")}>{g.name}</span>
              {rows.map((r) => {
                const isDone = r.group === "done" || ticking.includes(r.id);
                const selected = r.id === selectedId;
                return (
                  <div
                    key={r.id}
                    className={cn(
                      "group/row flex items-start rounded-2xl transition-colors",
                      selected ? "bg-chip" : "hover:bg-card-hover",
                    )}
                  >
                    {r.group === "done" ? (
                      <span aria-hidden className="grid h-11 w-9 shrink-0 place-items-center pl-1">
                        <span className="border-ok bg-ok text-ground grid h-3.5 w-3.5 place-items-center rounded-full border-2">
                          <Check size={9} strokeWidth={3} />
                        </span>
                      </span>
                    ) : (
                      <button
                        type="button"
                        aria-label={`Mark “${r.title || "Untitled reminder"}” as done`}
                        title={r.rrule ? "Done, move to the next time" : "Mark as done"}
                        disabled={ticking.includes(r.id)}
                        onClick={() => void tick(r)}
                        className="group/tick grid h-11 w-9 shrink-0 cursor-pointer place-items-center rounded-xl pl-1 focus-visible:outline-2 focus-visible:outline-accent"
                      >
                        <span
                          className={cn(
                            "grid h-3.5 w-3.5 place-items-center rounded-full border-2 transition-colors",
                            isDone
                              ? "border-ok bg-ok text-ground"
                              : r.group === "overdue"
                                ? "border-accent text-transparent group-hover/tick:text-accent"
                                : "border-faint text-transparent group-hover/tick:border-ok group-hover/tick:text-ok",
                          )}
                        >
                          <Check size={9} strokeWidth={3} />
                        </span>
                      </button>
                    )}
                    <Link
                      data-row=""
                      href={`/reminders/${r.id}${q}`}
                      scroll={false}
                      onClick={requestDetailScroll}
                      aria-current={selected ? "true" : undefined}
                      className="text-text flex min-w-0 flex-1 items-start gap-3 rounded-2xl py-3 pr-3 pl-1 no-underline focus-visible:outline-2 focus-visible:outline-accent"
                    >
                      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <span
                          title={r.title}
                          className={cn("line-clamp-2 text-sm break-words", isDone && "text-muted line-through")}
                        >
                          {r.title || "Untitled reminder"}
                        </span>
                        <span className="text-muted flex flex-wrap gap-x-2.5 text-xs">
                          <span className={cn("num", r.group === "overdue" && "text-accent")}>{r.whenText}</span>
                          {r.late && <span className="text-accent">{r.late}</span>}
                          {r.rrule && <span>{r.repeatText}</span>}
                          {r.link && (
                            <span className="max-w-[16ch] truncate" title={r.link.label}>
                              {r.link.label}
                            </span>
                          )}
                          {r.paused && <span className="text-accent">Paused</span>}
                          {r.snoozed && <span>Snoozed</span>}
                        </span>
                      </span>
                      <ChannelIcons channels={r.channels} className="text-faint shrink-0 pt-1" size={13} />
                    </Link>
                  </div>
                );
              })}
            </div>
          );
        })}
        </div>
      </ScrollArea>
    </>
  );
}
