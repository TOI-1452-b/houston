"use client";
// Left "Calendars" card: per account a header line (provider, account, ⋯), per calendar one line
// (color, name, visibility toggle, ⋯ with color, rename, solo, default). Alt-click / long-press =
// solo. Hover dims other calendars' events.
// Drop an event on a row to move it there. Collapses into a pill row at phone width.
import { useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { ScrollArea } from "@/components/ui/layout";
import { fieldClass } from "@/components/ui/primitives";
import { Toggle } from "@/components/ui/controls";
import { Menu, menuItem } from "./Menu";
import type { CalendarView } from "./types";
import { syncFreshness } from "./format";
import { Lock } from "./TimeGrid";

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
  onDisconnect: (c: CalendarView) => void;
  onConnect: () => void;
  onDropEvent: (eventId: number, calendarId: number) => void;
  syncing: number | null;
};

const LETTER: Record<string, string> = { google: "G", microsoft: "M", icloud: "A", proton: "P" };

export function CalendarsCard(p: CalendarsCardProps) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const enabled = p.calendars.filter((c) => c.enabled);
  const accounts = groupAccounts(p.calendars);
  const writable = enabled.filter((c) => c.canWrite);
  const defaultId = writable.find((c) => c.isDefaultTarget)?.id ?? writable[0]?.id;
  const hasProton = enabled.some((c) => !c.canWrite);

  return (
    <>
      {/* Phone: pill row */}
      <div className="flex gap-1.5 overflow-x-auto pb-1 md:hidden" aria-label="Calendars">
        {enabled.map((c) => (
          <button
            key={c.id}
            onClick={() => p.onToggle(c)}
            aria-pressed={c.visible && (p.solo == null || p.solo === c.id)}
            className={cn(
              "bg-card border-border flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1.5 text-[12px]",
              !(c.visible && (p.solo == null || p.solo === c.id)) && "opacity-45",
            )}
          >
            <span className="h-2.5 w-2.5 rounded-[3px]" style={{ background: c.color }} />
            {c.displayName}
            {!c.canWrite && <Lock />}
          </button>
        ))}
        <button
          onClick={() => setMobileOpen((o) => !o)}
          className="bg-chip shrink-0 cursor-pointer rounded-full px-3 py-1.5 text-[12px]"
          aria-expanded={mobileOpen}
        >
          {mobileOpen ? "Close" : "Manage"}
        </button>
      </div>

      <aside
        aria-label="Calendars"
        className={cn(
          "bg-card border-border min-w-0 flex-col gap-3.5 rounded-[24px] border px-5 py-6 md:flex md:max-w-[320px] md:flex-[1_1_260px]",
          mobileOpen ? "flex" : "hidden",
        )}
      >
        <div className="flex items-center justify-between">
          <h2 className="lbl text-text m-0 font-normal">Calendars</h2>
          {p.calendars.some((c) => c.sample) ? (
            <span
              className="text-faint text-[12px]"
              title="Sample accounts from the seed. Connect your own to replace them."
            >
              Sample data
            </span>
          ) : (
            <span className="text-muted text-[12px]">
              <span className="num">{accounts.length}</span> {accounts.length === 1 ? "account" : "accounts"}
            </span>
          )}
        </div>
        <ScrollArea maxHeight={520} label="Calendar list" className="-mr-1 flex flex-col gap-3">
          {accounts.map(({ account, cals }) => (
            <AccountBlock key={account.accountId} account={account} cals={cals} {...p} />
          ))}
          {!accounts.length && (
            <p className="text-muted m-0 text-[13px]">
              Connect Google, Microsoft, iCloud or Proton to see everything in one place.
            </p>
          )}
        </ScrollArea>
        <button
          onClick={p.onConnect}
          className="border-border-strong hover:bg-inner cursor-pointer rounded-full border border-dashed px-3.5 py-3 text-[13px] transition-colors"
        >
          Connect calendar
        </button>
        <label className="mt-auto flex flex-col gap-1.5 pt-1.5">
          <span className="lbl">New events go to</span>
          <select
            className={fieldClass}
            value={defaultId ?? ""}
            onChange={(e) => p.onPatch(Number(e.target.value), { isDefaultTarget: true })}
            disabled={!writable.length}
          >
            {!writable.length && <option value="">No writable calendar</option>}
            {writable.map((c) => (
              <option key={c.id} value={c.id}>
                {c.fullName}
              </option>
            ))}
          </select>
          <span className="text-faint text-[12px]">
            Default when no smart rule matches.{hasProton ? " Proton is read-only and can't receive new events." : ""}
          </span>
        </label>
      </aside>
    </>
  );
}

function AccountBlock({ account, cals, ...p }: { account: CalendarView; cals: CalendarView[] } & CalendarsCardProps) {
  const [showHidden, setShowHidden] = useState(false);
  const status = account.accountStatus;
  const on = cals.filter((c) => c.enabled);
  const off = cals.filter((c) => !c.enabled);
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
      <div className="flex min-w-0 items-center gap-2 pr-0.5 pl-1">
        <ProviderMark provider={account.provider} />
        <span
          className="text-muted min-w-0 flex-1 truncate text-[12px]"
          title={account.accountName ?? account.providerLabel}
        >
          {account.accountLabel}
        </span>
        {problem && (
          <span className="text-accent shrink-0 text-[12px]" title={account.lastError ?? undefined}>
            {problem}
          </span>
        )}
        <AccountMenu account={account} {...p} />
      </div>
      {status === "reconnect" && account.provider !== "proton" && (
        <button
          onClick={() => p.onReconnect(account)}
          className="bg-text text-ground mx-1 my-1 w-fit cursor-pointer rounded-full px-3 py-1 text-[12px] font-medium"
        >
          Reconnect
        </button>
      )}
      <ul className="m-0 flex list-none flex-col p-0">
        {on.map((c) => (
          <CalendarRow key={c.id} c={c} {...p} />
        ))}
      </ul>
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
                <span className="min-w-0 flex-1 truncate">{c.name}</span>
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

/** One line per calendar: color, name, visibility toggle, ⋯ for details (VITA-146). */
function CalendarRow({ c, ...p }: { c: CalendarView } & CalendarsCardProps) {
  const [renaming, setRenaming] = useState(false);
  const [dropOver, setDropOver] = useState(false);
  const press = useRef<ReturnType<typeof setTimeout> | null>(null);
  const shown = c.visible && (p.solo == null || p.solo === c.id);
  return (
    <li
      className={cn(
        "hover:bg-inner/70 relative flex min-h-10 items-center gap-2.5 rounded-xl px-1 transition-colors",
        dropOver && "ring-text bg-inner ring-1",
        p.solo === c.id && "bg-inner",
      )}
      onMouseEnter={() => p.onHover(c.id)}
      onMouseLeave={() => p.onHover(null)}
      onClick={(e) => {
        if (e.altKey) {
          e.preventDefault();
          p.onSolo(c.id);
        }
      }}
      onPointerDown={(e) => {
        if (e.pointerType !== "touch") return;
        press.current = setTimeout(() => p.onSolo(c.id), 500);
      }}
      onPointerUp={() => press.current && clearTimeout(press.current)}
      onPointerLeave={() => press.current && clearTimeout(press.current)}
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
      <span
        aria-hidden
        className={cn("h-3 w-3 shrink-0 rounded-[4px] transition-opacity", !shown && "opacity-40")}
        style={{ background: c.color }}
      />
      {renaming ? (
        <input
          autoFocus
          defaultValue={c.alias ?? c.name}
          aria-label={`Rename ${c.displayName}`}
          className="bg-ground border-line min-w-0 flex-1 rounded-md border px-1.5 py-0.5 text-[14px] outline-none"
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
      ) : (
        <span
          onDoubleClick={() => setRenaming(true)}
          className={cn("flex min-w-0 flex-1 items-center gap-1.5 text-[14px]", !shown && "text-muted")}
          title={c.alias ? `${c.displayName} (${c.name})` : c.displayName}
        >
          <span className="truncate">{c.displayName}</span>
          {!c.canWrite && <Lock className="text-muted" />}
        </span>
      )}
      <CalendarMenu c={c} onRename={() => setRenaming(true)} {...p} />
      <Toggle
        checked={c.visible}
        onChange={() => p.onToggle(c)}
        label={`Show ${c.displayName}`}
        hideLabel
        className="shrink-0 gap-0"
      />
    </li>
  );
}

function CalendarMenu({ c, onRename, ...p }: { c: CalendarView; onRename: () => void } & CalendarsCardProps) {
  return (
    <Menu
      label={`${c.displayName} options`}
      trigger={<Dots />}
      triggerClassName="text-muted hover:text-text grid h-8 w-8 place-items-center rounded-full"
      width={232}
      align="right"
    >
      {(close) => (
        <>
          <span className="text-muted flex flex-col px-3 pt-2 pb-1.5 text-[12px] leading-snug">
            <span className="text-text truncate text-[13px]">{c.fullName}</span>
            {c.canWrite ? (c.isDefaultTarget ? "Two-way sync, new events go here" : "Two-way sync") : "Read-only"}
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
                  "h-5 w-5 cursor-pointer rounded-md",
                  col === c.color && "ring-text ring-2 ring-offset-2 ring-offset-[#161615]",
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
      label={`${account.accountLabel} options`}
      trigger={<Dots />}
      triggerClassName="text-muted hover:text-text grid h-8 w-8 place-items-center rounded-full"
      align="right"
      width={232}
    >
      {(close) => (
        <>
          <span className="text-muted flex flex-col px-3 pt-2 pb-1.5 text-[12px] leading-snug">
            <span className="text-text truncate text-[13px]">{account.accountName ?? account.providerLabel}</span>
            {p.syncing === account.accountId ? "Syncing…" : `${status[0].toUpperCase()}${status.slice(1)}`}
          </span>
          {account.lastError && (
            <span className="text-accent px-3 pb-1.5 text-[12px] leading-snug">{account.lastError}</span>
          )}
          <button className={menuItem} onClick={() => (close(), p.onSyncNow(account.accountId))}>
            Sync now
          </button>
          {(account.provider === "google" || account.provider === "microsoft") && (
            <button className={menuItem} onClick={() => (close(), p.onReconnect(account))}>
              Reconnect
            </button>
          )}
          <button className={cn(menuItem, "text-accent")} onClick={() => (close(), p.onDisconnect(account))}>
            Disconnect
          </button>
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
      className="bg-chip text-muted grid h-5 w-5 shrink-0 place-items-center rounded-md text-[11px] font-medium"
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
