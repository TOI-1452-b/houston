"use client";
// Agent picker (VITA-154 teams): a combobox popover. Type to filter, arrows to move, Enter to pick,
// Esc to close. "assign" mode offers the project's team first, then other available agents (they join
// the team when picked), then unavailable ones, disabled, with the reason. "add" mode lists the agents
// not on the team yet. Fixed-positioned so the panel's scroll area doesn't clip it.
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Check, Search } from "lucide-react";
import { cn } from "@/lib/cn";
import { SettingsLink } from "@/components/settings/SettingsLink";
import type { AgentOption } from "@/server/agents/team";
import { AgentMark, AVAILABILITY } from "./AgentMark";
import { useTeam } from "./useTeam";

type Item =
  | { kind: "none"; key: string; label: string }
  | { kind: "agent"; key: string; agent: AgentOption; hint: string | null; disabled: boolean };
type Group = { label: string; items: Item[] };

const WIDTH = 320;

export function AgentPicker({
  projectId,
  mode,
  value,
  onPick,
  label,
  renderTrigger,
  triggerClassName,
  triggerId,
  align = "left",
}: {
  projectId: number;
  /** assign: a task's assignee · add: join the team · run: pick who runs a one-off dispatch (null = default agent). */
  mode: "assign" | "add" | "run";
  /** Current assignee (assign mode). */
  value?: string | null;
  /** null = unassign. */
  onPick: (name: string | null) => void;
  /** Accessible name of the trigger and the list, e.g. "Agent" or "Add agent to the team". */
  label: string;
  renderTrigger: (open: boolean) => React.ReactNode;
  triggerClassName?: string;
  triggerId?: string;
  align?: "left" | "right";
}) {
  const team = useTeam(projectId, { lazy: true });
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  // The active option by key, so filtering never points it at the wrong row.
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const root = useRef<HTMLSpanElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();

  const groups: Group[] = useMemo(() => {
    const d = team.data;
    if (!d) return [];
    const q = query.trim().toLowerCase();
    const byName = (a: AgentOption) => !!q && a.name.toLowerCase().includes(q);
    const hit = (a: AgentOption) => !q || byName(a) || (a.description ?? "").toLowerCase().includes(q);
    // While filtering, name matches come before description-only matches.
    const ranked = (list: AgentOption[]) => (q ? [...list].sort((a, b) => Number(byName(b)) - Number(byName(a))) : list);
    const item = (a: AgentOption, hint: string | null = null): Item => ({
      kind: "agent",
      key: a.name,
      agent: a,
      hint: a.availability === "served" ? hint : a.reason,
      disabled: a.availability !== "served",
    });
    const others = ranked(d.candidates.filter((a) => a.availability === "served" && hit(a)));
    const unavailable = ranked(d.candidates.filter((a) => a.availability !== "served" && hit(a)));
    const out: Group[] = [];
    if (mode === "assign" || mode === "run") {
      const none = mode === "assign" ? "No agent" : "Default agent";
      if ((mode === "run" || value) && (!q || none.toLowerCase().includes(q)))
        out.push({ label: "", items: [{ kind: "none", key: "__none", label: none }] });
      const members = ranked(d.members.filter(hit));
      // Hermes down / restarting is transient: a team member can still be picked, the run is queued and retried.
      const transient = (a: AgentOption) => a.availability === "unreachable" || a.availability === "unknown";
      if (members.length) out.push({ label: "Project team", items: members.map((a) => (transient(a) ? { ...item(a), disabled: false } : item(a))) });
      // The team is the gate: other agents are shown but can't be picked until they join the team.
      if (others.length) out.push({ label: "Other agents", items: others.map((a) => ({ ...item(a), hint: "Not on this project's team", disabled: true })) });
    } else if (others.length) out.push({ label: "Available", items: others.map((a) => item(a)) });
    if (unavailable.length) out.push({ label: "Unavailable", items: unavailable.map((a) => item(a)) });
    return out;
  }, [team.data, query, mode, value]);
  const flat = useMemo(() => groups.flatMap((g) => g.items), [groups]);
  const enabled = useMemo(() => flat.map((it, i) => (it.kind === "agent" && it.disabled ? -1 : i)).filter((i) => i >= 0), [flat]);

  // Active row: the one the user moved to; while filtering the first name match; else the current
  // value; else the first enabled row.
  const active = (() => {
    const moved = flat.findIndex((it) => it.key === activeKey);
    if (moved >= 0 && enabled.includes(moved)) return moved;
    const q = query.trim().toLowerCase();
    const named = q ? enabled.find((i) => flat[i].kind === "agent" && flat[i].key.toLowerCase().includes(q)) : undefined;
    if (named !== undefined) return named;
    const cur = flat.findIndex((it) => (it.kind === "agent" ? it.key === value : !value));
    return cur >= 0 && enabled.includes(cur) ? cur : (enabled[0] ?? -1);
  })();
  const setActive = (i: number) => setActiveKey(flat[i]?.key ?? null);

  useLayoutEffect(() => {
    const el = pop.current;
    if (!open || !el || !root.current) return;
    const r = root.current.getBoundingClientRect();
    const w = Math.min(WIDTH, window.innerWidth - 16);
    el.style.width = `${w}px`;
    const left = Math.min(Math.max(8, align === "right" ? r.right - w : r.left), window.innerWidth - w - 8);
    const below = r.bottom + 6;
    el.style.left = `${left}px`;
    el.style.top = `${below + el.offsetHeight <= window.innerHeight - 8 ? below : Math.max(8, r.top - 6 - el.offsetHeight)}px`;
  });

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => !root.current?.contains(e.target as Node) && !pop.current?.contains(e.target as Node) && setOpen(false);
    const onScroll = (e: Event) => !pop.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onScroll);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    document.getElementById(`${listId}-${active}`)?.scrollIntoView({ block: "nearest" });
  }, [active, open, listId]);

  const show = () => {
    setQuery("");
    setActiveKey(null);
    setOpen(true);
    void team.load();
    requestAnimationFrame(() => input.current?.focus());
  };
  const close = (refocus = true) => {
    setOpen(false);
    if (refocus) trigger.current?.focus();
  };
  const pick = (i: number) => {
    const it = flat[i];
    if (!it || (it.kind === "agent" && it.disabled)) return;
    close();
    onPick(it.kind === "none" ? null : it.key);
  };
  const step = (dir: 1 | -1) => {
    if (!enabled.length) return;
    const pos = enabled.indexOf(active);
    setActive(enabled[(pos + dir + enabled.length) % enabled.length]);
  };
  const onKey = (e: React.KeyboardEvent) => {
    const keys: Record<string, () => void> = {
      ArrowDown: () => step(1),
      ArrowUp: () => step(-1),
      Home: () => setActive(enabled[0] ?? -1),
      End: () => setActive(enabled.at(-1) ?? -1),
      Enter: () => pick(active),
    };
    if (keys[e.key]) {
      e.preventDefault();
      keys[e.key]();
    } else if (e.key === "Escape") {
      // Don't let the panel close too.
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (e.key === "Tab") close(false);
  };

  let index = -1;
  const d = team.data;
  const noAgentsAtAll = !!d && !d.directory.error && d.members.length === 0 && d.candidates.length === 0;

  return (
    <span ref={root} className="relative inline-flex max-w-full min-w-0">
      <button
        ref={trigger}
        id={triggerId}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={label}
        onClick={() => (open ? close() : show())}
        onKeyDown={(e) => {
          if (!open && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
            e.preventDefault();
            show();
          }
        }}
        className={triggerClassName}
      >
        {renderTrigger(open)}
      </button>
      {open && (
        <div
          ref={pop}
          className="bg-overlay border-border-strong rounded-card shadow-overlay fixed z-50 flex max-h-[min(420px,70vh)] flex-col overflow-hidden border text-[13px]"
          style={{ left: -9999, top: -9999, width: WIDTH }}
          onKeyDown={onKey}
        >
          <div data-field className="border-line flex items-center gap-2 border-b px-3">
            <Search size={14} aria-hidden className="text-faint shrink-0" />
            <input
              ref={input}
              role="combobox"
              aria-label={label}
              aria-expanded
              aria-controls={listId}
              aria-autocomplete="list"
              aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
              autoComplete="off"
              spellCheck={false}
              name="agent-search"
              placeholder="Find an agent…"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setActiveKey(null);
              }}
              className="text-text placeholder:text-faint h-10 min-w-0 flex-1 bg-transparent"
            />
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1" aria-live="polite" aria-busy={team.loading && !d}>
            {!d && team.loading && (
              <div className="flex flex-col gap-1 p-1">
                <span className="text-muted px-2 py-1 text-[12px]">Asking Hermes for agents…</span>
                {[0, 1, 2].map((i) => (
                  <span key={i} className="bg-inner rounded-inner block h-9 animate-pulse motion-reduce:animate-none" />
                ))}
              </div>
            )}
            {!d && team.error && (
              <div className="flex flex-col items-start gap-2 p-2">
                <p className="text-bad m-0 text-[12px]">{team.error}</p>
                <button type="button" onClick={() => void team.reload()} className="text-text cursor-pointer text-[12px] underline-offset-2 hover:underline">
                  Try again
                </button>
              </div>
            )}
            {d?.directory.error && (
              <p className="text-muted m-0 px-2 py-2 text-[12px]">
                {d.directory.error}{" "}
                <SettingsLink to="hermes" className="text-text underline-offset-2 hover:underline">
                  Open Hermes settings
                </SettingsLink>
              </p>
            )}
            {noAgentsAtAll && <p className="text-muted m-0 px-2 py-2 text-[12px]">Hermes lists no agents yet.</p>}
            {d && !d.directory.error && !noAgentsAtAll && flat.length === 0 && (
              <p className="text-muted m-0 px-2 py-2 text-[12px]">
                {query ? `No agent matches “${query}”.` : mode === "add" ? "Every agent is already on the team." : "No agents to pick."}
              </p>
            )}
            <ul id={listId} role="listbox" aria-label={label} className="m-0 list-none p-0">
              {groups.map((g, gi) => (
                <li key={g.label || gi} role="presentation" className={cn(gi > 0 && "border-line mt-1 border-t pt-1")}>
                  {g.label && (
                    <div role="presentation" className="text-faint px-2 pt-1.5 pb-1 text-[12px] font-medium">
                      {g.label}
                    </div>
                  )}
                  <ul role="group" aria-label={g.label || undefined} className="m-0 list-none p-0">
                    {g.items.map((it) => {
                      const i = ++index;
                      const selected = it.kind === "agent" ? it.key === value : mode === "run" && !value;
                      const disabled = it.kind === "agent" && it.disabled;
                      return (
                        <li
                          key={it.key}
                          id={`${listId}-${i}`}
                          role="option"
                          aria-selected={selected}
                          aria-disabled={disabled || undefined}
                          onPointerMove={() => !disabled && setActive(i)}
                          onClick={() => pick(i)}
                          className={cn(
                            "rounded-inner flex items-center gap-2.5 px-2 py-1.5",
                            disabled ? "cursor-default" : "cursor-pointer",
                            i === active && !disabled && "bg-card-hover",
                          )}
                        >
                          {it.kind === "none" ? (
                            <>
                              <span aria-hidden className="border-border-strong rounded-chip size-6 shrink-0 border border-dashed" />
                              <span className="text-muted">{it.label}</span>
                            </>
                          ) : (
                            <>
                              <AgentMark name={it.agent.name} dim={disabled} />
                              <span className="flex min-w-0 flex-1 flex-col">
                                <span translate="no" className={cn("truncate", disabled ? "text-muted" : "text-text")}>
                                  {it.agent.name}
                                  {selected && <span className="sr-only"> (assigned)</span>}
                                </span>
                                {(disabled ? it.hint : it.agent.description) && (
                                  <span className="text-faint line-clamp-2 text-[12px] leading-[1.35]">{disabled ? it.hint : it.agent.description}</span>
                                )}
                              </span>
                              {disabled ? (
                                <span className="text-muted shrink-0 text-[12px]">{AVAILABILITY[it.agent.availability].label}</span>
                              ) : it.hint ? (
                                <span className="text-faint shrink-0 text-[12px]">{it.hint}</span>
                              ) : selected ? (
                                <Check size={14} aria-hidden className="text-accent-text shrink-0" />
                              ) : null}
                            </>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </li>
              ))}
            </ul>
          </div>
          <div className="border-line text-faint border-t px-3 py-2 text-[12px]">
            Keys and profiles live in{" "}
            <SettingsLink to="hermes" className="text-muted hover:text-text underline-offset-2 hover:underline">
              Settings › Hermes agents
            </SettingsLink>
          </div>
        </div>
      )}
    </span>
  );
}
