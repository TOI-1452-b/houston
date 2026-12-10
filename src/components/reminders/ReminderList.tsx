"use client";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTransition } from "react";
import { Plus } from "lucide-react";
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
              {rows.map((r) => (
                <Link
                  key={r.id}
                  href={`/reminders/${r.id}${q}`}
                  scroll={false}
                  onClick={requestDetailScroll}
                  aria-current={r.id === selectedId ? "true" : undefined}
                  className={cn(
                    "text-text flex items-start gap-3 rounded-2xl p-3 no-underline transition-colors",
                    r.id === selectedId ? "bg-chip" : "hover:bg-[#1C1C1B]",
                  )}
                >
                  <span
                    aria-hidden
                    className={cn(
                      "mt-1.5 h-3 w-3 shrink-0 rounded-full border-2",
                      r.group === "overdue" ? "border-accent" : r.group === "done" ? "border-ok bg-ok" : "border-faint",
                    )}
                  />
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span
                      title={r.title}
                      className={cn(
                        "line-clamp-2 text-sm break-words",
                        r.group === "done" && "text-muted line-through",
                      )}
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
              ))}
            </div>
          );
        })}
      </ScrollArea>
    </>
  );
}
