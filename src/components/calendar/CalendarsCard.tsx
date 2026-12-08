"use client";
// Left "Calendars" card: per account and calendar a row with color, alias, account, mode chip,
// sync freshness and show/hide. Alt-click / long-press = solo. Hover dims other calendars' events.
// Drop an event on a row to move it there. Collapses into a pill row at phone width.
import { useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { ScrollArea } from "@/components/ui/layout";
import { fieldClass } from "@/components/ui/primitives";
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
  onPatch: (id: number, patch: { alias?: string | null; color?: string; enabled?: boolean; isDefaultTarget?: boolean }) => void;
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
            className={cn("bg-card border-border flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1.5 text-[12px]", !(c.visible && (p.solo == null || p.solo === c.id)) && "opacity-45")}
          >
            <span className="h-2.5 w-2.5 rounded-[3px]" style={{ background: c.color }} />
            {c.displayName}
            {!c.canWrite && <Lock />}
          </button>
        ))}
        <button onClick={() => setMobileOpen((o) => !o)} className="bg-chip shrink-0 cursor-pointer rounded-full px-3 py-1.5 text-[12px]" aria-expanded={mobileOpen}>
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
          <span className="lbl text-text">Calendars</span>
          <span className="text-muted font-mono text-[11px]">
            {accounts.length} {accounts.length === 1 ? "source" : "sources"}
          </span>
        </div>
        <ScrollArea maxHeight={520} label="Calendar list" className="-mr-1 flex flex-col gap-2.5">
          {accounts.map(({ account, cals }) => (
            <AccountBlock key={account.accountId} account={account} cals={cals} {...p} />
          ))}
          {!accounts.length && <p className="text-muted m-0 text-[13px]">Connect Google, Microsoft, iCloud or Proton to see everything in one place.</p>}
        </ScrollArea>
        <button onClick={p.onConnect} className="border-border-strong hover:bg-inner cursor-pointer rounded-full border border-dashed px-3.5 py-3 text-[13px] transition-colors">
          + Connect calendar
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
  const fresh = account.sample
    ? "sample data"
    : status === "reconnect"
      ? "needs reconnect"
      : status === "error"
        ? "sync error"
        : status === "pending"
          ? "connecting…"
          : account.live
            ? "live"
            : syncFreshness(account.lastSyncAt);
  return (
    <div className="bg-inner flex flex-col gap-2 rounded-2xl p-3">
      <div className="flex items-center gap-2.5">
        <span className="text-ground grid h-[26px] w-[26px] shrink-0 place-items-center rounded-lg text-[12px] font-medium" style={{ background: on[0]?.color ?? "#9B9890" }}>
          {LETTER[account.provider]}
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-[14px]">{account.accountLabel}</span>
          <span className="text-muted truncate font-mono text-[10px]">{account.accountName ?? account.providerLabel}</span>
        </span>
        <AccountMenu account={account} {...p} />
      </div>
      <div className="flex flex-wrap gap-1.5">
        <span className={cn("rounded-full px-2 py-0.5 font-mono text-[10px]", on.some((c) => c.canWrite) ? "text-ok bg-[rgba(141,184,169,.14)]" : "bg-line text-[#C9C6BE]")}>
          {on.some((c) => c.canWrite) ? "Two-way" : "Read-only"}
        </span>
        <span className={cn("rounded-full px-2 py-0.5 font-mono text-[10px]", status === "reconnect" || status === "error" ? "text-accent bg-[rgba(240,138,110,.14)]" : "bg-line text-muted")} title={account.lastError ?? undefined}>
          {p.syncing === account.accountId ? "syncing…" : fresh}
        </span>
      </div>
      {(status === "reconnect" || status === "error") && account.lastError && <p className="text-muted m-0 text-[12px]">{account.lastError}</p>}
      {status === "reconnect" && account.provider !== "proton" && (
        <button onClick={() => p.onReconnect(account)} className="bg-text text-ground w-fit cursor-pointer rounded-full px-3 py-1 text-[12px] font-medium">
          Reconnect
        </button>
      )}
      <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
        {on.map((c) => (
          <CalendarRow key={c.id} c={c} {...p} />
        ))}
      </ul>
      {off.length > 0 && (
        <div className="flex flex-col gap-1">
          <button onClick={() => setShowHidden((s) => !s)} className="text-faint hover:text-text w-fit cursor-pointer text-[11px]">
            {showHidden ? "Hide" : `${off.length} more not synced`}
          </button>
          {showHidden &&
            off.map((c) => (
              <label key={c.id} className="text-muted flex items-center gap-2 px-1 text-[12px]">
                <input type="checkbox" checked={false} onChange={() => p.onPatch(c.id, { enabled: true })} className="accent-text h-3.5 w-3.5" />
                {c.name}
              </label>
            ))}
        </div>
      )}
    </div>
  );
}

function CalendarRow({ c, ...p }: { c: CalendarView } & CalendarsCardProps) {
  const [renaming, setRenaming] = useState(false);
  const [palette, setPalette] = useState(false);
  const [dropOver, setDropOver] = useState(false);
  const press = useRef<ReturnType<typeof setTimeout> | null>(null);
  const shown = c.visible && (p.solo == null || p.solo === c.id);
  return (
    <li
      className={cn("hover:bg-card/60 relative flex items-center gap-2 rounded-lg px-1 py-1 transition-colors", dropOver && "ring-text bg-card ring-1", p.solo === c.id && "bg-card")}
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
      title="Alt-click (or long-press) to show only this calendar"
    >
      <button
        aria-label={`Color of ${c.displayName}`}
        aria-expanded={palette}
        onClick={(e) => {
          if (e.altKey) return;
          setPalette((o) => !o);
        }}
        className="h-3.5 w-3.5 shrink-0 cursor-pointer rounded-[4px]"
        style={{ background: c.color }}
      />
      {palette && (
        <div role="listbox" aria-label="Calendar color" className="bg-card border-border-strong absolute top-8 left-0 z-30 grid grid-cols-4 gap-1.5 rounded-xl border p-2 shadow-[0_8px_24px_rgba(0,0,0,.45)]" onMouseLeave={() => setPalette(false)}>
          {p.palette.map((col) => (
            <button
              key={col}
              role="option"
              aria-selected={col === c.color}
              aria-label={col}
              onClick={() => (p.onPatch(c.id, { color: col }), setPalette(false))}
              className={cn("h-6 w-6 cursor-pointer rounded-md", col === c.color && "ring-text ring-2 ring-offset-2 ring-offset-[#161615]")}
              style={{ background: col }}
            />
          ))}
        </div>
      )}
      {renaming ? (
        <input
          autoFocus
          defaultValue={c.alias ?? c.name}
          aria-label="Alias"
          className="bg-ground border-line min-w-0 flex-1 rounded-md border px-1.5 py-0.5 text-[13px] outline-none"
          onKeyDown={(e) => {
            if (e.key === "Enter") (e.currentTarget as HTMLInputElement).blur();
            if (e.key === "Escape") setRenaming(false);
          }}
          onBlur={(e) => {
            setRenaming(false);
            const v = e.currentTarget.value.trim();
            if (v !== (c.alias ?? c.name)) p.onPatch(c.id, { alias: v === c.name ? null : v });
          }}
        />
      ) : (
        <button onDoubleClick={() => setRenaming(true)} className="flex min-w-0 flex-1 cursor-default flex-col text-left" title={c.alias ? `${c.name} (renamed)` : "Double-click to rename"}>
          <span className={cn("flex items-center gap-1 truncate text-[13px]", !shown && "text-muted")}>
            {c.displayName}
            {!c.canWrite && <Lock className="text-muted" />}
            {c.isDefaultTarget && <span className="text-faint font-mono text-[9px]">default</span>}
          </span>
        </button>
      )}
      {!renaming && (
        <button onClick={() => setRenaming(true)} aria-label={`Rename ${c.displayName}`} className="text-faint hover:text-text cursor-pointer px-1 text-[11px]">
          ✎
        </button>
      )}
      <input type="checkbox" checked={c.visible} onChange={() => p.onToggle(c)} aria-label={`Show ${c.displayName}`} className="accent-text h-4 w-4 shrink-0 cursor-pointer" />
    </li>
  );
}

function AccountMenu({ account, ...p }: { account: CalendarView } & CalendarsCardProps) {
  const [open, setOpen] = useState(false);
  return (
    <span className="relative">
      <button aria-label={`${account.accountLabel} options`} aria-expanded={open} onClick={() => setOpen((o) => !o)} className="text-muted hover:text-text cursor-pointer rounded-full px-1.5 text-[15px] leading-none">
        ⋯
      </button>
      {open && (
        <div className="bg-card border-border-strong absolute top-6 right-0 z-30 flex w-44 flex-col rounded-xl border p-1 text-[13px] shadow-[0_8px_24px_rgba(0,0,0,.45)]" onMouseLeave={() => setOpen(false)}>
          <button className="hover:bg-inner cursor-pointer rounded-lg px-3 py-2 text-left" onClick={() => (setOpen(false), p.onSyncNow(account.accountId))}>
            Sync now
          </button>
          {(account.provider === "google" || account.provider === "microsoft") && (
            <button className="hover:bg-inner cursor-pointer rounded-lg px-3 py-2 text-left" onClick={() => (setOpen(false), p.onReconnect(account))}>
              Reconnect
            </button>
          )}
          <button className="hover:bg-inner text-accent cursor-pointer rounded-lg px-3 py-2 text-left" onClick={() => (setOpen(false), p.onDisconnect(account))}>
            Disconnect
          </button>
        </div>
      )}
    </span>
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
