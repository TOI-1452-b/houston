"use client";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Plus, SignalHigh, SignalLow, SignalMedium } from "lucide-react";
import { ClampText } from "@/components/ui/text";
import { cn } from "@/lib/cn";
import { STATUS_LABEL, TASK_STATUSES, dueInfo, type TaskStatus } from "@/server/projects/rules";
import { useFormatDate, useFormatTime } from "@/components/ui/date";
import { PRIORITY_LABEL, PRIORITY_TONE, dueChipText } from "./format";
import type { BoardTask } from "./types";
import { AgentMark } from "@/components/agents/AgentMark";

type Drag = {
  id: number;
  mode: "pointer" | "keyboard";
  fromStatus: TaskStatus;
  fromIndex: number;
  status: TaskStatus;
  index: number;
  x: number;
  y: number;
  offX: number;
  offY: number;
  w: number;
};

type Pending = {
  id: number;
  pointerId: number;
  type: string;
  sx: number;
  sy: number;
  el: HTMLElement;
  timer: ReturnType<typeof setTimeout> | null;
};

/**
 * Kanban board (VITA-99). Drag & drop with mouse, touch (long-press) and keyboard
 * (Space picks up, arrows move, Space drops, Esc cancels) with screen reader announcements.
 * `onMove(id, status, index)` gets the index among the column's visible cards (filters applied).
 */
export function Board({
  tasks,
  visible,
  selectedId,
  tz,
  now,
  onOpen,
  onMove,
  onAdd,
  yearAlways = false,
  agentAssignees,
}: {
  /** taskId → assigned agent name (VITA-154 teams), shown as a small mark on the card. */
  agentAssignees?: Record<number, string>;
  /** Print the year on every date (the view spans more than the current year). */
  yearAlways?: boolean;
  tasks: BoardTask[];
  visible: (t: BoardTask) => boolean;
  selectedId: number | null;
  tz: string;
  now: Date;
  onOpen: (id: number) => void;
  onMove: (id: number, status: TaskStatus, index: number) => void;
  onAdd: (status: TaskStatus, title: string) => Promise<boolean>;
}) {
  const [drag, setDrag] = useState<Drag | null>(null);
  const [adding, setAdding] = useState<TaskStatus | null>(null);
  const [announce, setAnnounce] = useState("");
  const dragRef = useRef<Drag | null>(null);
  const pending = useRef<Pending | null>(null);
  const suppressClick = useRef(false);
  const colRefs = useRef<Partial<Record<TaskStatus, HTMLElement | null>>>({});
  const focusAfter = useRef<number | null>(null);
  // Column that just got a card from the inline add: scroll it to the end once the card arrives.
  const revealEnd = useRef<{ status: TaskStatus; count: number } | null>(null);
  useEffect(() => {
    const r = revealEnd.current;
    if (!r) return;
    const n = tasks.filter((t) => t.status === r.status).length;
    if (n <= r.count) return;
    revealEnd.current = null;
    const ul = colRefs.current[r.status]?.querySelector("ul");
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    ul?.scrollTo({ top: ul.scrollHeight, behavior: reduce ? "auto" : "smooth" });
  }, [tasks]);
  const addAndReveal = async (status: TaskStatus, title: string) => {
    revealEnd.current = { status, count: tasks.filter((t) => t.status === status).length };
    const ok = await onAdd(status, title);
    if (!ok) revealEnd.current = null;
    return ok;
  };

  const setD = useCallback((d: Drag | null) => {
    dragRef.current = d;
    setDrag(d);
  }, []);

  const column = useCallback(
    (s: TaskStatus, excludeId?: number) =>
      tasks.filter((t) => t.status === s && visible(t) && t.id !== excludeId).sort((a, b) => a.position - b.position || a.id - b.id),
    [tasks, visible],
  );

  const title = (id: number) => tasks.find((t) => t.id === id)?.title ?? "Task";

  /* ---------- pointer (mouse + touch) ---------- */

  const hitTest = useCallback((x: number, y: number): { status: TaskStatus; index: number } | null => {
    for (const s of TASK_STATUSES) {
      const el = colRefs.current[s];
      if (!el) continue;
      const r = el.getBoundingClientRect();
      if (x >= r.left && x <= r.right && y >= r.top - 40 && y <= r.bottom + 40) {
        const cards = [...el.querySelectorAll<HTMLElement>("[data-card]:not([data-dragging])")];
        const index = cards.filter((c) => {
          const cr = c.getBoundingClientRect();
          return cr.top + cr.height / 2 < y;
        }).length;
        return { status: s, index };
      }
    }
    return null;
  }, []);

  const preventTouchScroll = useCallback((e: TouchEvent) => {
    if (dragRef.current) e.preventDefault();
  }, []);

  // Handlers are stable via refs so add/removeEventListener match.
  const handlers = useRef({ move: (e: PointerEvent) => void e, up: (e: PointerEvent) => void e, cancel: () => {} });
  const onPointerMove = useCallback((e: PointerEvent) => handlers.current.move(e), []);
  const onPointerUp = useCallback((e: PointerEvent) => handlers.current.up(e), []);
  const onPointerCancel = useCallback(() => handlers.current.cancel(), []);

  const cleanup = useCallback(() => {
    const p = pending.current;
    if (p?.timer) clearTimeout(p.timer);
    p?.el.removeEventListener("touchmove", preventTouchScroll);
    pending.current = null;
    window.removeEventListener("pointermove", onPointerMove);
    window.removeEventListener("pointerup", onPointerUp);
    window.removeEventListener("pointercancel", onPointerCancel);
  }, [preventTouchScroll, onPointerMove, onPointerUp, onPointerCancel]);

  const begin = useCallback(
    (x: number, y: number) => {
      const p = pending.current;
      if (!p) return;
      const t = tasks.find((k) => k.id === p.id);
      if (!t) return;
      const r = p.el.getBoundingClientRect();
      const fromIndex = column(t.status).findIndex((k) => k.id === t.id);
      setD({
        id: t.id,
        mode: "pointer",
        fromStatus: t.status,
        fromIndex: Math.max(0, fromIndex),
        status: t.status,
        index: Math.max(0, fromIndex),
        x,
        y,
        offX: p.sx - r.left,
        offY: p.sy - r.top,
        w: r.width,
      });
      if (p.type === "touch") navigator.vibrate?.(10);
      setAnnounce(`Picked up ${t.title}.`);
    },
    [tasks, column, setD],
  );

  useEffect(() => {
    handlers.current.move = (e: PointerEvent) => {
      const p = pending.current;
      if (!p || e.pointerId !== p.pointerId) return;
      const d = dragRef.current;
      if (!d) {
        const dist = Math.hypot(e.clientX - p.sx, e.clientY - p.sy);
        if (p.type === "touch") {
          if (dist > 8) cleanup(); // a scroll, not a long-press
        } else if (dist > 5) begin(e.clientX, e.clientY);
        return;
      }
      e.preventDefault();
      const hit = hitTest(e.clientX, e.clientY);
      setD({ ...d, x: e.clientX, y: e.clientY, ...(hit ?? {}) });
      // Auto-scroll the left pane near its edges.
      const scroller = p.el.closest<HTMLElement>("[data-scroll-root]");
      if (scroller) {
        const r = scroller.getBoundingClientRect();
        if (e.clientY < r.top + 48) scroller.scrollBy(0, -14);
        else if (e.clientY > r.bottom - 48) scroller.scrollBy(0, 14);
      }
    };
    handlers.current.up = (e: PointerEvent) => {
      const p = pending.current;
      if (!p || e.pointerId !== p.pointerId) return;
      const d = dragRef.current;
      cleanup();
      if (!d) return;
      suppressClick.current = true;
      setTimeout(() => (suppressClick.current = false), 0);
      setD(null);
      if (d.status !== d.fromStatus || d.index !== d.fromIndex) {
        onMove(d.id, d.status, d.index);
        setAnnounce(`${title(d.id)} moved to ${STATUS_LABEL[d.status]}, position ${d.index + 1}.`);
      } else setAnnounce("Dropped in place.");
    };
    handlers.current.cancel = () => {
      cleanup();
      if (dragRef.current) setAnnounce("Move cancelled.");
      setD(null);
    };
  });

  const onCardPointerDown = (e: React.PointerEvent<HTMLElement>, id: number) => {
    if (e.button !== 0 || dragRef.current?.mode === "keyboard") return;
    cleanup();
    const el = e.currentTarget;
    const p: Pending = { id, pointerId: e.pointerId, type: e.pointerType, sx: e.clientX, sy: e.clientY, el, timer: null };
    pending.current = p;
    if (e.pointerType === "touch") {
      el.addEventListener("touchmove", preventTouchScroll, { passive: false });
      p.timer = setTimeout(() => begin(p.sx, p.sy), 350);
    }
    window.addEventListener("pointermove", onPointerMove, { passive: false });
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerCancel);
  };

  useEffect(() => () => cleanup(), [cleanup]);

  // Esc cancels a pointer drag too.
  useEffect(() => {
    if (drag?.mode !== "pointer") return;
    const k = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        handlers.current.cancel();
      }
    };
    window.addEventListener("keydown", k, true);
    return () => window.removeEventListener("keydown", k, true);
  }, [drag?.mode]);

  /* ---------- keyboard ---------- */

  const describe = (s: TaskStatus, index: number, id: number) =>
    `${STATUS_LABEL[s]}, position ${index + 1} of ${column(s, id).length + 1}.`;

  const onCardKeyDown = (e: React.KeyboardEvent<HTMLElement>, t: BoardTask) => {
    const d = dragRef.current;
    if (d && d.mode === "keyboard" && d.id === t.id) {
      const cols = TASK_STATUSES;
      let { status, index } = d;
      if (e.key === " " || e.key === "Enter") {
        e.preventDefault();
        setD(null);
        focusAfter.current = t.id;
        if (status !== d.fromStatus || index !== d.fromIndex) {
          onMove(t.id, status, index);
          setAnnounce(`Dropped ${t.title} in ${describe(status, index, t.id)}`);
        } else setAnnounce(`Dropped ${t.title} in its original place.`);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setD(null);
        focusAfter.current = t.id;
        setAnnounce(`Move cancelled. ${t.title} is back in ${STATUS_LABEL[d.fromStatus]}.`);
        return;
      }
      if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        const ci = cols.indexOf(status) + (e.key === "ArrowLeft" ? -1 : 1);
        if (ci < 0 || ci >= cols.length) return e.preventDefault();
        status = cols[ci];
        index = Math.min(index, column(status, t.id).length);
      } else if (e.key === "ArrowUp") index = Math.max(0, index - 1);
      else if (e.key === "ArrowDown") index = Math.min(column(status, t.id).length, index + 1);
      else return;
      e.preventDefault();
      focusAfter.current = t.id;
      setD({ ...d, status, index });
      setAnnounce(describe(status, index, t.id));
      return;
    }
    if (e.key === " ") {
      e.preventDefault();
      const fromIndex = column(t.status).findIndex((k) => k.id === t.id);
      setD({ id: t.id, mode: "keyboard", fromStatus: t.status, fromIndex, status: t.status, index: fromIndex, x: 0, y: 0, offX: 0, offY: 0, w: 0 });
      setAnnounce(`Picked up ${t.title}. ${describe(t.status, fromIndex, t.id)} Use arrow keys to move, Space to drop, Escape to cancel.`);
    } else if (e.key === "Enter") {
      e.preventDefault();
      onOpen(t.id);
    }
  };

  // Keep focus on the card while it moves between columns.
  useLayoutEffect(() => {
    if (focusAfter.current == null) return;
    const el = document.querySelector<HTMLElement>(`[data-card-id="${focusAfter.current}"]`);
    focusAfter.current = null;
    el?.focus();
  });

  /* ---------- render ---------- */

  const kb = drag?.mode === "keyboard" ? drag : null;
  const ptr = drag?.mode === "pointer" ? drag : null;
  const dragged = drag ? tasks.find((t) => t.id === drag.id) : null;

  const cardsFor = (s: TaskStatus) => {
    if (!kb) return column(s);
    const list = column(s, kb.id);
    if (kb.status === s && dragged) list.splice(kb.index, 0, dragged);
    return list;
  };

  return (
    <>
      <p id="board-dnd-help" className="sr-only">
        Press Space to pick up a card, arrow keys to move it, Space to drop, Escape to cancel. Enter opens the details.
      </p>
      <div className="sr-only" aria-live="assertive">
        {announce}
      </div>
      {/* Columns are as tall as their cards (the tallest one sets the row); a long column scrolls inside
          once the board reaches the bottom of the screen (PROJ-3). */}
      <div
        data-board-dragging={drag || kb ? "" : undefined}
        className="grid grid-cols-[repeat(4,minmax(200px,1fr))] gap-2.5 overflow-x-auto overscroll-x-contain pb-1 md:min-h-0 md:flex-1 md:grid-rows-[minmax(0,1fr)]"
      >
        {TASK_STATUSES.map((s) => {
          const cards = cardsFor(s);
          const isOver = (ptr && ptr.status === s) || (kb && kb.status === s);
          let indicatorAt = -1;
          if (ptr && ptr.status === s) indicatorAt = ptr.index;
          let nonDragIdx = 0;
          return (
            <div
              key={s}
              ref={(el) => {
                colRefs.current[s] = el;
              }}
              className={cn(
                "@container bg-inner rounded-inner flex min-w-0 flex-col gap-2 border border-dashed p-2.5 transition-colors duration-150 md:min-h-0",
                isOver ? "border-border-strong" : "border-transparent",
              )}
            >
              <div className="flex min-h-8 items-center gap-2 pl-1">
                <span className="truncate text-text-soft text-[13px] font-medium whitespace-nowrap">{STATUS_LABEL[s]}</span>
                <span className="text-muted num shrink-0 font-mono text-[12px]">{cards.filter((c) => !(ptr && c.id === ptr.id && ptr.status !== s)).length}</span>
              </div>
              <ul
                role="list"
                aria-label={`${STATUS_LABEL[s]}, ${cards.length} ${cards.length === 1 ? "task" : "tasks"}`}
                className={cn(
                  "-mx-1 my-0 flex max-h-[560px] min-h-0 list-none flex-col gap-2 overflow-y-auto overscroll-contain p-1 md:max-h-none",
                  // An empty column still needs a drop target while dragging.
                  cards.length === 0 && (drag ? "min-h-16" : "hidden"),
                )}
              >
                {cards.map((t) => {
                  const isDragged = drag?.id === t.id;
                  const showIndicator = ptr && !isDragged && nonDragIdx === indicatorAt;
                  if (!isDragged || !ptr) nonDragIdx++;
                  return (
                    <li key={t.id} className="flex flex-col gap-2">
                      {showIndicator && <Indicator />}
                      <Card
                        t={t}
                        agent={agentAssignees?.[t.id] ?? null}
                        tz={tz}
                        now={now}
                        yearAlways={yearAlways}
                        selected={selectedId === t.id}
                        dragging={isDragged && !!ptr}
                        lifted={isDragged && !!kb}
                        onPointerDown={(e) => onCardPointerDown(e, t.id)}
                        onKeyDown={(e) => onCardKeyDown(e, t)}
                        onClick={() => {
                          if (suppressClick.current || drag) return;
                          onOpen(t.id);
                        }}
                      />
                    </li>
                  );
                })}
                {ptr && ptr.status === s && indicatorAt >= nonDragIdx && (
                  <li>
                    <Indicator />
                  </li>
                )}
              </ul>
              {/* "+ Add" sits at the end of the column, where the new card lands (VITA-99). */}
              {adding === s ? (
                <AddInline status={s} onAdd={addAndReveal} onClose={() => setAdding(null)} />
              ) : (
                <button
                  type="button"
                  onClick={() => setAdding(s)}
                  aria-label={`Add task to ${STATUS_LABEL[s]}`}
                  className="text-muted hover:text-text hover:bg-chip rounded-full flex h-8 shrink-0 cursor-pointer items-center gap-1.5 self-start px-2.5 text-[12px] transition-colors duration-150"
                >
                  <Plus size={14} aria-hidden />
                  <span className="whitespace-nowrap">Add task</span>
                </button>
              )}
            </div>
          );
        })}
      </div>
      {ptr && dragged && (
        <div
          aria-hidden
          className="pointer-events-none fixed z-50"
          style={{ left: ptr.x - ptr.offX, top: ptr.y - ptr.offY, width: ptr.w }}
        >
          <CardBody t={dragged} agent={agentAssignees?.[dragged.id] ?? null} tz={tz} now={now} yearAlways={yearAlways} className="border-border-strong bg-card-hover shadow-overlay" />
        </div>
      )}
    </>
  );
}

function Indicator() {
  return <span aria-hidden className="bg-accent block h-0.5 rounded-full" />;
}

function Card({
  t,
  agent,
  tz,
  now,
  yearAlways,
  selected,
  dragging,
  lifted,
  onPointerDown,
  onKeyDown,
  onClick,
}: {
  t: BoardTask;
  agent: string | null;
  tz: string;
  now: Date;
  yearAlways: boolean;
  selected: boolean;
  dragging: boolean;
  lifted: boolean;
  onPointerDown: (e: React.PointerEvent<HTMLElement>) => void;
  onKeyDown: (e: React.KeyboardEvent<HTMLElement>) => void;
  onClick: () => void;
}) {
  return (
    <div
      role="button"
      tabIndex={0}
      data-card
      data-card-id={t.id}
      data-dragging={dragging ? "" : undefined}
      aria-roledescription="draggable task"
      aria-describedby="board-dnd-help"
      aria-pressed={lifted || undefined}
      aria-label={`${t.title}${t.status === "done" ? ", done" : ""}${agent ? `, agent ${agent}` : ""}`}
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
      onClick={onClick}
      onContextMenu={(e) => e.preventDefault()}
      className="cursor-grab touch-manipulation outline-none select-none [-webkit-touch-callout:none] focus-visible:rounded-inner focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus active:cursor-grabbing"
    >
      <CardBody
        t={t}
        agent={agent}
        tz={tz}
        now={now}
        yearAlways={yearAlways}
        className={cn(
          lifted ? "border-accent bg-card-hover" : selected ? "border-accent" : "border-border hover:border-border-strong",
          dragging && "opacity-45",
        )}
      />
    </div>
  );
}

function CardBody({
  t,
  agent,
  tz,
  now,
  yearAlways,
  className,
}: {
  t: BoardTask;
  agent?: string | null;
  tz: string;
  now: Date;
  yearAlways: boolean;
  className?: string;
}) {
  const fmt = useFormatDate();
  const fmtTime = useFormatTime();
  const due = dueInfo(
    { dueAt: t.dueAt ? new Date(t.dueAt) : null, dueHasTime: t.dueHasTime, status: t.status, completedAt: t.completedAt ? new Date(t.completedAt) : null },
    now,
    tz,
  );
  const dueText = dueChipText(due, t, (d) => fmt(d, { year: yearAlways ? "always" : "auto" }), (d) => fmtTime(d));
  return (
    <div
      className={cn(
        "bg-card rounded-inner flex w-full flex-col gap-2 border px-3.5 py-3 transition-[background-color,border-color,opacity] duration-150 ease-out",
        className,
      )}
    >
      <ClampText text={t.title} className="text-text text-[13px] leading-[1.4]" />
      <span className="flex flex-wrap items-center gap-1.5">
        <span
          role="img"
          className={cn("inline-flex", PRIORITY_TONE[t.priority])}
          title={`Priority: ${PRIORITY_LABEL[t.priority]}`}
          aria-label={`Priority ${PRIORITY_LABEL[t.priority]}`}
        >
          {t.priority === "high" ? <SignalHigh size={14} aria-hidden /> : t.priority === "medium" ? <SignalMedium size={14} aria-hidden /> : <SignalLow size={14} aria-hidden />}
        </span>
        {dueText && (
          <span
            className={cn(
              "num rounded-chip border px-1.5 py-px font-mono text-[11px]",
              due.kind === "overdue"
                ? "bg-accent-soft border-accent/45 text-accent-text"
                : due.kind === "today"
                  ? "border-accent/45 text-accent-text"
                  : "bg-chip border-border text-muted",
            )}
          >
            {dueText}
          </span>
        )}
        {t.milestoneName && (
          <span title={t.milestoneName} className="bg-chip border-border text-muted rounded-chip max-w-[140px] truncate border px-1.5 py-px text-[12px]">
            {t.milestoneName}
          </span>
        )}
        {t.checklistTotal > 0 && (
          <span className="text-faint num font-mono text-[11px]" title={`Checklist: ${t.checklistDone} of ${t.checklistTotal} done`}>
            {t.checklistDone}/{t.checklistTotal}
          </span>
        )}
        {(t.createdBy === "claude_mcp" || agent) && (
          <span className="ml-auto flex items-center gap-1.5">
            {t.createdBy === "claude_mcp" && (
              <span className="text-blue text-[12px]" title="Created by Claude">
                By Claude
              </span>
            )}
            {agent && (
              <span className="inline-flex" title={`Agent: ${agent}`} data-card-agent={agent}>
                <AgentMark name={agent} size={16} />
              </span>
            )}
          </span>
        )}
      </span>
    </div>
  );
}

function AddInline({
  status,
  onAdd,
  onClose,
}: {
  status: TaskStatus;
  onAdd: (s: TaskStatus, title: string) => Promise<boolean>;
  onClose: () => void;
}) {
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLInputElement>(null);
  return (
    <input
      ref={ref}
      autoFocus
      value={value}
      disabled={busy}
      aria-label={`New task in ${STATUS_LABEL[status]}`}
      placeholder="Task title, Enter saves"
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => !value.trim() && onClose()}
      onKeyDown={async (e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          setValue("");
          onClose();
        }
        if (e.key === "Enter" && value.trim()) {
          setBusy(true);
          const ok = await onAdd(status, value.trim());
          setBusy(false);
          if (ok) setValue("");
          requestAnimationFrame(() => ref.current?.focus());
        }
      }}
      className="bg-card border-border text-text rounded-inner hover:border-border-strong w-full border px-3 py-2 text-[13px] transition-colors duration-150"
    />
  );
}
