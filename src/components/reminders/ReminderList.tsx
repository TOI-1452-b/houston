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
            className="bg-inner border-border hover:border-border-strong text-text-soft hover:text-text rounded-inner h-8 shrink-0 cursor-pointer border px-2.5 text-[12px] transition-colors duration-150"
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
            className="text-muted hover:text-text hover:bg-card-hover rounded-inner grid h-8 w-8 shrink-0 cursor-pointer place-items-center transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-50"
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
              <span className={cn("lbl px-3 pt-3 pb-1", g.id === "overdue" && "text-accent-text")}>{g.name}</span>
              {rows.map((r) => {
                const isDone = r.group === "done" || ticking.includes(r.id);
                const selected = r.id === selectedId;
                return (
                  <div
                    key={r.id}
                    className={cn(
                      "group/row rounded-inner flex items-start border-l-2 transition-colors duration-150",
                      selected ? "bg-card-hover border-accent" : "hover:bg-card-hover border-transparent",
                    )}
                  >
                    {r.group === "done" ? (
                      <span aria-hidden className="grid h-11 w-9 shrink-0 place-items-center pl-1">
                        <span className="border-blue bg-blue text-card rounded-chip grid h-4 w-4 place-items-center border-[1.5px]">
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
                        className="group/tick rounded-inner grid h-11 w-9 shrink-0 cursor-pointer place-items-center pl-1"
                      >
                        <span
                          className={cn(
                            "rounded-chip grid h-4 w-4 place-items-center border-[1.5px] transition-colors duration-150",
                            isDone
                              ? "border-blue bg-blue text-card"
                              : r.group === "overdue"
                                ? "border-accent group-hover/tick:text-accent-text text-transparent"
                                : "border-border-strong group-hover/tick:border-blue group-hover/tick:text-blue text-transparent",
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
                      className="text-text rounded-inner flex min-w-0 flex-1 items-start gap-3 py-3 pr-3 pl-1 no-underline"
                    >
                      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <span
                          title={r.title}
                          className={cn("line-clamp-2 text-sm break-words", isDone && "text-muted line-through")}
                        >
                          {r.title || "Untitled reminder"}
                        </span>
                        <span className="text-muted flex flex-wrap gap-x-2.5 text-xs">
                          <span className={cn("num font-mono", r.group === "overdue" && "text-accent-text")}>{r.whenText}</span>
                          {r.late && <span className="text-accent-text">{r.late}</span>}
                          {r.rrule && <span>{r.repeatText}</span>}
                          {r.link && (
                            <span className="max-w-[16ch] truncate" title={r.link.label}>
                              {r.link.label}
                            </span>
                          )}
                          {r.paused && <span className="text-accent-text">Paused</span>}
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
