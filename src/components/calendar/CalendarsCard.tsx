"use client";
// Left "Calendars" card (VITA-146): per account one line (provider, address, ⋯ on hover), per
// calendar one row: a color checkbox that shows/hides it, the name (two lines, then "…" with a
// tooltip) and ⋯ on hover (color, rename, solo, default, stop syncing). Read-only calendars
// (holidays, week numbers, shared links) sit under a quiet "Read-only" label instead of a lock
// on every row. Alt-click / long-press = solo. Hover dims other calendars' events. Drop an event
// on a row to move it there. The list scrolls inside the card; a quiet "Calendar settings" link
// (the settings modal) stays at the bottom; "Manage account" opens Settings › Connections.
// Collapses into a pill row at phone width.
import { useRef, useState } from "react";
import { Settings2 } from "lucide-react";
import { cn } from "@/lib/cn";
import { ScrollArea } from "@/components/ui/layout";
import { PillButton } from "@/components/ui/primitives";
import { SettingsLink } from "@/components/settings/SettingsLink";
import { openSettings } from "@/components/settings/settings-nav";
import { Menu, menuItem } from "./Menu";
import type { CalendarView } from "./types";
import { calendarName, syncFreshness } from "./format";

export type CalendarsCardProps = {
  calendars: CalendarView[];
  palette: string[];
  solo: number | null;
  onHover: (id: number | null) => void;
  onToggle: (c: CalendarView) => void;
  onSolo: (id: number) => void;
  onPatch: (
    id: number,
    patch: { alias?: string | null; color?: string; enabled?: boolean; isDefaultTarget?: boolean },
  ) => void;
  onSyncNow: (accountId: number) => void;
  onReconnect: (c: CalendarView) => void;
  onConnect: () => void;
  onDropEvent: (eventId: number, calendarId: number) => void;
  syncing: number | null;
};

const LETTER: Record<string, string> = { google: "G", microsoft: "M", icloud: "A", proton: "P" };
/** ⋯ buttons appear on row hover / keyboard focus where a mouse can hover; always on touch. */
const revealOnHover =
  "[@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 [@media(hover:hover)]:group-focus-within:opacity-100 [@media(hover:hover)]:aria-expanded:opacity-100";

export function CalendarsCard(p: CalendarsCardProps) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const enabled = p.calendars.filter((c) => c.enabled);
  const accounts = groupAccounts(p.calendars);
  const writable = enabled.filter((c) => c.canWrite);
  const target = writable.find((c) => c.isDefaultTarget) ?? writable[0];

  return (
    <>
      {/* Phone: pill row */}
      <div className="flex shrink-0 gap-1.5 overflow-x-auto [scrollbar-width:none] md:hidden" aria-label="Calendars">
        {enabled.map((c) => {
          const shown = c.visible && (p.solo == null || p.solo === c.id);
          return (
            <button
              key={c.id}
              onClick={() => p.onToggle(c)}
              aria-pressed={shown}
              title={c.fullName + (c.canWrite ? "" : " (read-only)")}
              className={cn(
                "bg-card border-border hover:bg-card-hover rounded-inner flex max-w-[180px] shrink-0 cursor-pointer items-center gap-1.5 border px-3 py-1.5 text-[12px] transition-colors duration-150",
                !shown && "text-muted",
              )}
            >
              <span
                className="rounded-xs h-2.5 w-2.5 shrink-0 border"
                style={{ background: shown ? c.color : "transparent", borderColor: c.color }}
              />
              <span className="truncate">{calendarName(c)}</span>
            </button>
          );
        })}
        <button
          onClick={() => setMobileOpen((o) => !o)}
          className="bg-chip hover:bg-chip-hover rounded-inner shrink-0 cursor-pointer px-3 py-1.5 text-[12px] font-medium transition-colors duration-150"
          aria-expanded={mobileOpen}
        >
          {mobileOpen ? "Close" : "Manage"}
        </button>
      </div>

      <aside
        aria-label="Calendars"
        className={cn(
          "bg-card border-border rounded-card min-h-0 min-w-0 shrink-0 flex-col gap-3 border px-4 pt-5 pb-4 md:flex md:w-[264px] xl:w-[296px]",
          mobileOpen ? "flex max-h-[60%]" : "hidden",
        )}
      >
        <div className="flex items-center justify-between px-1">
          <h2 className="m-0 text-[15px] font-medium">Calendars</h2>
          {p.calendars.some((c) => c.sample) && (
            <span className="text-faint text-[12px]" title="Sample accounts from the seed. Connect your own to replace them.">
              Sample data
            </span>
          )}
        </div>
        <ScrollArea label="Calendar list" className="-mr-1 flex min-h-0 flex-1 flex-col gap-4">
          {accounts.map(({ account, cals }) => (
            <AccountBlock key={account.accountId} account={account} cals={cals} {...p} />
          ))}
          {!accounts.length && (
            <p className="text-muted m-0 px-1 text-[13px]">
              Connect Google, Microsoft, iCloud or Proton to see all your events in one place.
            </p>
          )}
          <button
            onClick={p.onConnect}
            className="text-muted hover:text-text hover:bg-card-hover rounded-inner flex w-full shrink-0 cursor-pointer items-center gap-2.5 px-1 py-2 text-left text-[13px] transition-colors duration-150"
          >
            <span aria-hidden className="grid h-4 w-4 place-items-center">
              <svg viewBox="0 0 16 16" width="14" height="14">
                <path d="M8 3v10M3 8h10" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
              </svg>
            </span>
            {accounts.length ? "Connect another calendar" : "Connect calendar"}
          </button>
        </ScrollArea>
        <SettingsLink
          to="calendar"
          title={
            target
              ? `Work hours, rules, busy blockers. New events go to ${target.fullName} unless a rule says otherwise.`
              : "Work hours, rules, busy blockers"
          }
          className="text-muted hover:text-text hover:bg-card-hover rounded-inner flex w-full shrink-0 items-center gap-2.5 px-1 py-2 text-[13px] no-underline transition-colors duration-150"
        >
          <Settings2 size={14} className="shrink-0" aria-hidden />
          Calendar settings
        </SettingsLink>
      </aside>
    </>
  );
}

function AccountBlock({ account, cals, ...p }: { account: CalendarView; cals: CalendarView[] } & CalendarsCardProps) {
  const [showHidden, setShowHidden] = useState(false);
  const status = account.accountStatus;
  const on = cals.filter((c) => c.enabled);
  const own = on.filter((c) => c.canWrite);
  const readOnly = on.filter((c) => !c.canWrite);
  const off = cals.filter((c) => !c.enabled);
  const address = account.accountName ?? account.accountLabel;
  const problem =
    status === "reconnect"
      ? "Needs reconnect"
      : status === "error"
        ? "Sync error"
        : status === "pending"
          ? "Connecting…"
          : status === "disconnected"
            ? "Disconnected"
            : null;
  return (
    <div className="flex flex-col gap-0.5">
      <div className="group flex min-h-8 min-w-0 items-center gap-2 pl-1">
        <ProviderMark provider={account.provider} />
        <span className="text-muted min-w-0 flex-1 truncate text-[12px]" title={`${account.providerLabel}: ${address}`}>
          {address}
        </span>
        {problem && (
          <span className="text-accent-text shrink-0 text-[12px]" title={account.lastError ?? undefined}>
            {problem}
          </span>
        )}
        <AccountMenu account={account} {...p} />
      </div>
      {status === "reconnect" && account.provider !== "proton" && (
        <PillButton size="sm" variant="outline" onClick={() => p.onReconnect(account)} className="mx-1 my-1 w-fit">
          Reconnect
        </PillButton>
      )}
      {own.length > 0 && (
        <ul className="m-0 flex list-none flex-col p-0">
          {own.map((c) => (
            <CalendarRow key={c.id} c={c} {...p} />
          ))}
        </ul>
      )}
      {readOnly.length > 0 && (
        <>
          {own.length > 0 && (
            <span
              className="text-faint px-1 pt-1.5 pb-0.5 text-[12px]"
              title="Subscribed calendars (holidays, week numbers, shared links): you can show and hide them, not add events"
            >
              Read-only
            </span>
          )}
          <ul className="m-0 flex list-none flex-col p-0" aria-label={own.length ? "Read-only calendars" : undefined}>
            {readOnly.map((c) => (
              <CalendarRow key={c.id} c={c} {...p} />
            ))}
          </ul>
        </>
      )}
      {off.length > 0 && (
        <div className="flex flex-col gap-0.5 pl-1">
          <button
            onClick={() => setShowHidden((s) => !s)}
            aria-expanded={showHidden}
            className="text-faint hover:text-text w-fit cursor-pointer py-1 text-[12px]"
          >
            {showHidden ? "Hide calendars not synced" : `${off.length} more not synced`}
          </button>
          {showHidden &&
            off.map((c) => (
              <span key={c.id} className="text-muted flex min-w-0 items-center gap-2 py-1 text-[13px]">
                <span className="min-w-0 flex-1 truncate" title={c.name}>
                  {calendarName(c)}
                </span>
                <button
                  onClick={() => p.onPatch(c.id, { enabled: true })}
                  className="text-text shrink-0 cursor-pointer text-[12px] underline-offset-2 hover:underline"
                >
                  Sync
                </button>
              </span>
            ))}
        </div>
      )}
    </div>
  );
}

/** One row per calendar: color checkbox + name (show/hide), ⋯ for details (VITA-146). */
function CalendarRow({ c, ...p }: { c: CalendarView } & CalendarsCardProps) {
  const [renaming, setRenaming] = useState(false);
  const [dropOver, setDropOver] = useState(false);
  const press = useRef<ReturnType<typeof setTimeout> | null>(null);
  const shown = c.visible && (p.solo == null || p.solo === c.id);
  const name = calendarName(c);
  return (
    <li
      className={cn(
        "group hover:bg-card-hover rounded-inner relative flex min-h-9 items-center gap-1 transition-colors duration-150",
        dropOver && "ring-accent bg-card-hover ring-1",
        p.solo === c.id && "bg-card-hover",
      )}
      onMouseEnter={() => p.onHover(c.id)}
      onMouseLeave={() => p.onHover(null)}
      onDragOver={(e) => {
        if (!c.canWrite || !e.dataTransfer.types.includes("text/x-event-id")) return;
        e.preventDefault();
        setDropOver(true);
      }}
      onDragLeave={() => setDropOver(false)}
      onDrop={(e) => {
        setDropOver(false);
        const id = Number(e.dataTransfer.getData("text/x-event-id"));
        if (id) p.onDropEvent(id, c.id);
      }}
    >
      {renaming ? (
        <span className="flex min-w-0 flex-1 items-center gap-2.5 py-1 pl-1">
          <Swatch color={c.color} shown={shown} />
          <input
            autoFocus
            defaultValue={c.alias ?? c.name}
            aria-label={`Rename ${name}`}
            className="bg-inner border-border rounded-chip min-w-0 flex-1 border px-1.5 py-0.5 text-[14px]"
            onKeyDown={(e) => {
              if (e.key === "Enter") (e.currentTarget as HTMLInputElement).blur();
              if (e.key === "Escape") setRenaming(false);
            }}
            onBlur={(e) => {
              setRenaming(false);
              const v = e.currentTarget.value.trim();
              if (v && v !== (c.alias ?? c.name)) p.onPatch(c.id, { alias: v === c.name ? null : v });
            }}
          />
        </span>
      ) : (
        <button
          type="button"
          role="checkbox"
          aria-checked={shown}
          onClick={(e) => (e.altKey ? p.onSolo(c.id) : p.onToggle(c))}
          onPointerDown={(e) => {
            if (e.pointerType !== "touch") return;
            press.current = setTimeout(() => p.onSolo(c.id), 500);
          }}
          onPointerUp={() => press.current && clearTimeout(press.current)}
          onPointerLeave={() => press.current && clearTimeout(press.current)}
          title={`${c.fullName}${c.canWrite ? "" : " (read-only)"}\n${shown ? "Click to hide" : "Click to show"}, Alt-click to show only this one`}
          className="rounded-inner flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 py-1.5 pl-1 text-left"
        >
          <Swatch color={c.color} shown={shown} />
          <span className={cn("line-clamp-2 min-w-0 text-[14px] leading-snug break-words", !shown && "text-muted")}>
            {name}
          </span>
        </button>
      )}
      <CalendarMenu c={c} onRename={() => setRenaming(true)} {...p} />
    </li>
  );
}

/** Calendar color as a checkbox: filled with a check when shown, outlined when hidden. */
function Swatch({ color, shown }: { color: string; shown: boolean }) {
  return (
    <span
      aria-hidden
      className="rounded-chip grid h-4 w-4 shrink-0 place-items-center border-[1.5px] transition-colors duration-150"
      style={{ background: shown ? color : "transparent", borderColor: color }}
    >
      {shown && (
        <svg viewBox="0 0 12 12" width="10" height="10">
          {/* Dark tick on the calendar's own (data) colour, which does not change with the mode. */}
          <path d="M2.5 6.2 5 8.5l4.5-5" stroke="black" strokeOpacity={0.85} strokeWidth="1.8" fill="none" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )}
    </span>
  );
}

function CalendarMenu({ c, onRename, ...p }: { c: CalendarView; onRename: () => void } & CalendarsCardProps) {
  return (
    <Menu
      label={`${calendarName(c)} options`}
      trigger={<Dots />}
      triggerClassName={cn("text-muted hover:text-text hover:bg-chip rounded-inner grid h-8 w-8 shrink-0 place-items-center transition-colors duration-150", revealOnHover)}
      width={232}
      align="right"
    >
      {(close) => (
        <>
          <span className="text-muted flex flex-col px-3 pt-2 pb-1.5 text-[12px] leading-snug">
            <span className="text-text line-clamp-2 text-[13px] break-words">{c.name}</span>
            {c.canWrite
              ? c.isDefaultTarget
                ? "You can add events here. New events go here."
                : "You can add events here."
              : "Read-only: you can show and hide it, not add events."}
          </span>
          <div role="radiogroup" aria-label="Color" className="grid grid-cols-8 gap-1 px-3 pt-1 pb-2">
            {p.palette.map((col) => (
              <button
                key={col}
                type="button"
                role="radio"
                aria-checked={col === c.color}
                aria-label={`Color ${col}`}
                onClick={() => p.onPatch(c.id, { color: col })}
                className={cn(
                  "rounded-chip h-5 w-5 cursor-pointer",
                  col === c.color && "ring-text ring-offset-card ring-2 ring-offset-2",
                )}
                style={{ background: col }}
              />
            ))}
          </div>
          <button className={menuItem} onClick={() => (close(), onRename())}>
            Rename
          </button>
          <button className={menuItem} onClick={() => (close(), p.onSolo(c.id))}>
            {p.solo === c.id ? "Show all calendars" : "Show only this calendar"}
          </button>
          {c.canWrite && !c.isDefaultTarget && (
            <button className={menuItem} onClick={() => (close(), p.onPatch(c.id, { isDefaultTarget: true }))}>
              Use for new events
            </button>
          )}
          <button className={menuItem} onClick={() => (close(), p.onPatch(c.id, { enabled: false }))}>
            Stop syncing
          </button>
        </>
      )}
    </Menu>
  );
}

function AccountMenu({ account, ...p }: { account: CalendarView } & CalendarsCardProps) {
  const status = account.sample ? "Sample data" : account.live ? "Live" : syncFreshness(account.lastSyncAt);
  return (
    <Menu
      label={`${account.accountName ?? account.accountLabel} options`}
      trigger={<Dots />}
      triggerClassName={cn("text-muted hover:text-text hover:bg-chip rounded-inner grid h-8 w-8 shrink-0 place-items-center transition-colors duration-150", revealOnHover)}
      align="right"
      width={232}
    >
      {(close) => (
        <>
          <span className="text-muted flex flex-col px-3 pt-2 pb-1.5 text-[12px] leading-snug">
            <span className="text-text text-[13px] break-all">{account.accountName ?? account.providerLabel}</span>
            {p.syncing === account.accountId ? "Syncing…" : `${status[0].toUpperCase()}${status.slice(1)}`}
          </span>
          {account.lastError && (
            <span className="text-bad px-3 pb-1.5 text-[12px] leading-snug">{account.lastError}</span>
          )}
          <button className={menuItem} onClick={() => (close(), p.onSyncNow(account.accountId))}>
            Sync now
          </button>
          {(account.provider === "google" || account.provider === "microsoft") && (
            <button className={menuItem} onClick={() => (close(), p.onReconnect(account))}>
              Reconnect
            </button>
          )}
          {/* Disconnecting also affects this account's mail, so it lives in Settings › Connections
              (sample accounts are not listed there; Settings › Dashboard and modules deletes them). */}
          {!account.sample && (
            <button className={menuItem} onClick={() => (close(), openSettings("connections.accounts"))}>
              Manage account
            </button>
          )}
        </>
      )}
    </Menu>
  );
}

function ProviderMark({ provider }: { provider: CalendarView["provider"] }) {
  const name = { google: "Google", microsoft: "Microsoft", icloud: "iCloud", proton: "Proton" }[provider] ?? provider;
  return (
    <span
      role="img"
      aria-label={name}
      title={name}
      className="bg-chip text-muted rounded-chip grid h-5 w-5 shrink-0 place-items-center text-[11px] font-medium"
    >
      {LETTER[provider]}
    </span>
  );
}

function Dots() {
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden>
      <circle cx="3.5" cy="8" r="1.3" fill="currentColor" />
      <circle cx="8" cy="8" r="1.3" fill="currentColor" />
      <circle cx="12.5" cy="8" r="1.3" fill="currentColor" />
    </svg>
  );
}

function groupAccounts(cals: CalendarView[]) {
  const map = new Map<number, { account: CalendarView; cals: CalendarView[] }>();
  for (const c of cals) {
    const g = map.get(c.accountId) ?? { account: c, cals: [] };
    g.cals.push(c);
    map.set(c.accountId, g);
  }
  return [...map.values()];
}
