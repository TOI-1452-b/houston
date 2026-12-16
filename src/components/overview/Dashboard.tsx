"use client";
// Overview grid with in-place edit mode (VITA-132). A pen button opens edit mode; widgets are moved
// by dragging (or arrow keys), resized by dragging an edge or the corner (or Shift + arrow keys),
// removed with × (undo in a toast) and added from the tray under the grid. Every change is saved
// on its own (debounced), so there is no Save or Cancel, only Done.
//
// Desktop: 12-column grid, tiles are rectangles x / y / w / h (math in ./grid). In view mode it is
// a CSS grid whose rows grow with content; in edit mode rows are fixed (48 px + 16 px gap) and tiles
// are absolutely positioned, so left/top/width/height transition smoothly when others make room.
// Phone: one column, reorder only (drag the handle or Alt/arrow keys); tiles keep their natural
// height there, and a full-width tile has nothing to resize.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, GripHorizontal, Pencil, Plus, RotateCcw, X } from "lucide-react";
import { cn } from "@/lib/cn";
import { PillButton } from "@/components/ui/primitives";
import { ConfirmDialog } from "./Dialog";
import { saveDashboardAction, setDeviceAction } from "./actions";
import {
  GAP,
  GRID_COLS,
  MAX_H,
  MIN_H,
  ROW_UNIT,
  SIZE_NAME,
  addItem,
  bottom,
  byPosition,
  defaultLayout,
  displaySize,
  dragPreview,
  moveIndex,
  moveTo,
  nudge,
  pxHeight,
  removeItem,
  resizeTo,
  stack,
  type Device,
  type GridItem,
  type Size,
} from "./grid";

export type TileInfo = {
  id: string;
  title: string;
  description: string;
  sizes: Size[];
  minW: number;
  switchesOn: string;
  needs: string | null;
  /** Toast text after removing it on this device (what turns off). */
  removedMessage: string;
};

type Props = {
  device: Device;
  layout: GridItem[];
  /** Desktop layout, for the size phone tiles show. */
  desktop: GridItem[];
  /** `?edit=1`: edit mode was asked for in the URL (palette, settings, shortcut). */
  edit: boolean;
  /** `?add=<widget>`: place this widget right away (from "X is not on your dashboard"). */
  add: string | null;
  /** Each widget on the dashboard, rendered at its current size. */
  tiles: Record<string, React.ReactNode>;
  /** Edit mode only: every widget rendered at every size it supports (live preview while resizing). */
  variants: Record<string, Partial<Record<Size, React.ReactNode>>> | null;
  infos: TileInfo[];
  /** Greeting and headline; the pen button sits next to it. */
  intro: React.ReactNode;
};

const PHONE_QUERY = "(max-width: 767px)";
const PITCH = ROW_UNIT + GAP; // one grid row incl. gap
const SAVE_DELAY = 500;
const PENDING_KEY = "cc:dashboard-pending";
const EASE = "cubic-bezier(.2,.8,.2,1)";

type Drag = {
  widget: string;
  kind: "move" | "resize";
  edge: "e" | "s" | "se";
  pointerId: number;
  startX: number;
  startY: number;
  startScroll: number;
  colPitch: number;
  origin: GridItem;
  base: GridItem[];
  started: boolean;
};

type Toast = { text: string; undo?: GridItem[]; retry?: boolean } | null;

/* Positions in edit mode: % of the container for columns, px for rows. */
const colCalc = (n: number) => `calc((100% - ${(GRID_COLS - 1) * GAP}px) / ${GRID_COLS} * ${n} + ${GAP * n}px)`;
const widthCalc = (w: number) => `calc((100% - ${(GRID_COLS - 1) * GAP}px) / ${GRID_COLS} * ${w} + ${GAP * (w - 1)}px)`;

export function Dashboard({ device, layout, desktop, edit, add, tiles, variants, infos, intro }: Props) {
  const router = useRouter();
  const [editing, setEditing] = useState(edit);
  const [items, setItems] = useState(layout);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [delta, setDelta] = useState({ dx: 0, dy: 0 });
  const [preview, setPreview] = useState<GridItem[] | null>(null);
  const [announce, setAnnounce] = useState("");
  const [toast, setToast] = useState<Toast>(null);
  const [status, setStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [fresh, setFresh] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const gridRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<Drag | null>(null);
  const itemsRef = useRef(items);
  const [unsaved, setUnsaved] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saving = useRef<Promise<void> | null>(null);
  /** The change that waits to be saved, with the layout (device) it belongs to. */
  const pending = useRef<{ device: Device; items: GridItem[] } | null>(null);

  // The URL asked for edit mode (palette, settings link, back/forward).
  const [seenEdit, setSeenEdit] = useState(edit);
  if (seenEdit !== edit) {
    setSeenEdit(edit);
    setEditing(edit);
  }
  // New layout from the server (refresh, other tab, MCP): take it unless local changes wait to be
  // saved. A switch between the phone and desktop layout always takes the new one; a change still
  // waiting is saved to the layout it was made on.
  const [seenLayout, setSeenLayout] = useState(layout);
  const [seenDevice, setSeenDevice] = useState(device);
  if (seenLayout !== layout || seenDevice !== device) {
    const switched = seenDevice !== device;
    setSeenLayout(layout);
    setSeenDevice(device);
    if (switched) {
      setItems(layout);
      setDrag(null);
      setPreview(null);
    } else if (!unsaved && !drag) setItems(layout);
  }
  useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  const info = useCallback((id: string) => infos.find((i) => i.id === id), [infos]);
  const phone = device === "phone";
  const shown = preview ?? items;
  const list = phone ? stack(shown) : [...shown].sort(byPosition);

  // Desktop edit mode renders tiles in array order so a change never moves DOM nodes (a moved node
  // would skip its transition). Once the tiles have settled, the array is put in reading order
  // again so Tab follows what you see.
  useEffect(() => {
    if (phone || drag) return;
    const sorted = [...items].sort(byPosition);
    if (sorted.every((it, n) => it === items[n])) return;
    const id = setTimeout(() => {
      setItems(sorted);
      itemsRef.current = sorted;
    }, 320);
    return () => clearTimeout(id);
  }, [items, drag, phone]);
  const missing = infos.filter((i) => !items.some((e) => e.widget === i.id));

  /* ---------------------------------------------------------------- saving */

  const flush = useCallback(async () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (saving.current) await saving.current;
    const job = pending.current;
    if (!job) return;
    pending.current = null;
    setUnsaved(false);
    setStatus("saving");
    const p = saveDashboardAction(job.device, job.items)
      .then(() => setStatus((s) => (s === "saving" ? "saved" : s)))
      .catch(() => {
        pending.current ??= job;
        setUnsaved(true);
        setStatus("error");
        setToast({ text: "Couldn't save the layout. Check the connection and try again.", retry: true });
      });
    saving.current = p;
    await p;
    saving.current = null;
  }, []);

  const commit = useCallback(
    (next: GridItem[], message?: string) => {
      setItems(next);
      itemsRef.current = next;
      pending.current = { device, items: next };
      setUnsaved(true);
      // A newer change makes a layout stashed on an earlier tab switch stale (see the pagehide save).
      try {
        sessionStorage.removeItem(PENDING_KEY);
      } catch {
        /* storage unavailable */
      }
      if (message) setAnnounce(message);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => void flush(), SAVE_DELAY);
    },
    [flush, device],
  );

  // Save before the tab goes away. A reload or a closed tab aborts a server action, so hiding the
  // page sends what still waits with a keepalive request that outlives the page (QA SHELL-6).
  useEffect(() => {
    const onHide = () => document.visibilityState === "hidden" && onPageHide();
    const onPageHide = () => {
      const job = pending.current;
      if (!job) return;
      pending.current = null;
      setUnsaved(false);
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      // A reload can render before this request lands; the next load re-applies it from here.
      try {
        sessionStorage.setItem(PENDING_KEY, JSON.stringify({ ...job, at: Date.now() }));
      } catch {
        /* storage unavailable: the request alone has to do */
      }
      void fetch("/api/overview/layout", {
        method: "POST",
        keepalive: true,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(job),
      }).catch(() => {});
    };
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", onPageHide);
      void flush();
    };
  }, [flush]);

  // After a reload: a change sent on the way out may not have been saved when this page was
  // rendered. Take it once (same device, a few seconds old at most) and save it again.
  useEffect(() => {
    let job: { device: Device; items: GridItem[]; at: number } | null = null;
    try {
      job = JSON.parse(sessionStorage.getItem(PENDING_KEY) ?? "null");
      sessionStorage.removeItem(PENDING_KEY);
    } catch {
      return;
    }
    if (!job || job.device !== device || Date.now() - job.at > 15_000 || !Array.isArray(job.items)) return;
    if (!same(job.items, itemsRef.current)) commit(job.items);
    // Only on the first load of this dashboard.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const cancelDrag = () => {
    dragRef.current = null;
    setDrag(null);
    setPreview(null);
    setDelta({ dx: 0, dy: 0 });
    setAnnounce("Move cancelled.");
  };

  /* ---------------------------------------------------------------- enter / leave */

  const enter = useCallback(() => {
    setEditing(true);
    setAnnounce("Editing the dashboard. Drag to move, drag an edge to resize, or use the arrow keys.");
    router.replace("/?edit=1", { scroll: false });
  }, [router]);

  const leave = useCallback(async () => {
    setEditing(false);
    setDrag(null);
    setPreview(null);
    setFresh(null);
    setAnnounce("Done editing. Layout saved.");
    await flush();
    router.replace("/", { scroll: false });
  }, [flush, router]);

  // Keyboard: E opens edit mode, Esc leaves it (or cancels a drag first).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const typing = t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
      if (document.querySelector("dialog[open], [role=dialog]")) return;
      if (!editing && (e.key === "e" || e.key === "E") && !e.metaKey && !e.ctrlKey && !e.altKey && !typing) {
        if (e.defaultPrevented) return;
        e.preventDefault();
        enter();
      } else if (editing && e.key === "Escape") {
        e.preventDefault();
        if (dragRef.current) cancelDrag();
        else void leave();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  /* ---------------------------------------------------------------- device + refresh */

  useEffect(() => {
    if (editing) return;
    const mq = window.matchMedia(PHONE_QUERY);
    const sync = () => {
      const want: Device = mq.matches ? "phone" : "desktop";
      if (want !== device) void setDeviceAction(want);
    };
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, [device, editing]);

  useEffect(() => {
    if (editing) return;
    const id = setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, 60_000);
    const onVis = () => document.visibilityState === "visible" && router.refresh();
    document.addEventListener("visibilitychange", onVis);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [editing, router]);

  /* ---------------------------------------------------------------- add / remove */

  // Focus the new tile (the tray button that added it is gone) and bring it into view.
  const scrollTo = (widget: string) =>
    requestAnimationFrame(() => {
      const el = gridRef.current?.querySelector<HTMLElement>(`[data-tile="${widget}"]`);
      el?.focus({ preventScroll: true });
      el?.scrollIntoView({
        behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
        block: "nearest",
      });
    });

  const addWidget = useCallback(
    (id: string) => {
      const i = info(id);
      if (!i || itemsRef.current.some((e) => e.widget === id)) return;
      let next = addItem(itemsRef.current, { id, sizes: i.sizes });
      if (phone) next = stack(next);
      commit(
        next,
        `${i.title} added. ${i.switchesOn === "Nothing else, analytics only" ? "" : `Switches on: ${i.switchesOn}.`}`,
      );
      setFresh(id);
      setToast(null);
      scrollTo(id);
      setTimeout(() => setFresh((f) => (f === id ? null : f)), 1600);
    },
    [commit, info, phone],
  );

  const remove = (id: string) => {
    const i = info(id);
    const before = itemsRef.current;
    const order = stack(before).map((x) => x.widget);
    const at = order.indexOf(id);
    const nextFocus = order[at + 1] ?? order[at - 1];
    commit(phone ? stack(removeItem(before, id)) : removeItem(before, id), i?.removedMessage);
    setToast({ text: i?.removedMessage ?? "Widget removed.", undo: before });
    // Keep keyboard focus in the grid: the next widget, else the Done button.
    requestAnimationFrame(() =>
      (
        gridRef.current?.querySelector<HTMLElement>(`[data-tile="${nextFocus}"]`) ??
        document.querySelector<HTMLElement>("#dashboard-edit-bar button:last-of-type")
      )?.focus({ preventScroll: true }),
    );
  };

  // `?add=<widget>` from the "not on your dashboard" page: place it once, then drop the parameter.
  const addedFromUrl = useRef(false);
  useEffect(() => {
    if (!add || !edit || addedFromUrl.current) return;
    addedFromUrl.current = true;
    addWidget(add);
    router.replace("/?edit=1", { scroll: false });
  }, [add, edit, addWidget, router]);

  /* ---------------------------------------------------------------- pointer drag (desktop) */

  const content = () => document.getElementById("content");

  const begin = (e: React.PointerEvent, widget: string, kind: Drag["kind"], edge: Drag["edge"] = "se") => {
    if (e.button !== 0 || phone) return;
    // Touch scrolls the page; on touch only the handle and the resize grips start a drag.
    const onHandle = (e.target as HTMLElement).closest("[data-drag-handle], [data-resize]");
    if (e.pointerType === "touch" && !onHandle) return;
    if ((e.target as HTMLElement).closest("[data-remove]")) return;
    const grid = gridRef.current;
    const origin = itemsRef.current.find((i) => i.widget === widget);
    if (!grid || !origin) return;
    e.preventDefault();
    const width = grid.getBoundingClientRect().width;
    dragRef.current = {
      widget,
      kind,
      edge,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      startScroll: content()?.scrollTop ?? 0,
      colPitch: (width - (GRID_COLS - 1) * GAP) / GRID_COLS + GAP,
      origin,
      base: itemsRef.current,
      started: kind === "resize" || !!onHandle,
    };
    if (dragRef.current.started) setDrag(dragRef.current);
  };

  useEffect(() => {
    let lastY = 0;
    let lastX = 0;
    let raf = 0;
    const update = () => {
      const d = dragRef.current;
      if (!d) return;
      const sc = content();
      const dx = lastX - d.startX;
      const dy = lastY - d.startY + ((sc?.scrollTop ?? 0) - d.startScroll);
      if (!d.started) {
        if (Math.hypot(dx, dy) < 5) return;
        d.started = true;
        setDrag({ ...d });
      }
      setDelta({ dx, dy });
      const m = info(d.widget);
      const next =
        d.kind === "move"
          ? dragPreview(d.base, d.widget, d.origin.x + dx / d.colPitch, d.origin.y + dy / PITCH)
          : resizeTo(
              d.base,
              d.widget,
              d.edge === "s" ? d.origin.w : (d.origin.w * d.colPitch + dx) / d.colPitch,
              d.edge === "e" ? d.origin.h : (d.origin.h * PITCH + dy) / PITCH,
              m?.minW ?? 1,
            );
      setPreview((p) => (p && same(p, next) ? p : next));
    };
    // Scroll the content area while the pointer is near its top or bottom edge.
    const autoScroll = () => {
      const sc = content();
      const d = dragRef.current;
      if (sc && d?.started) {
        const r = sc.getBoundingClientRect();
        const zone = 56;
        const v =
          lastY > r.bottom - zone ? lastY - (r.bottom - zone) : lastY < r.top + zone ? lastY - (r.top + zone) : 0;
        if (v) {
          sc.scrollTop += Math.round(v / 4);
          update();
        }
      }
      raf = requestAnimationFrame(autoScroll);
    };
    const onMove = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d || e.pointerId !== d.pointerId) return;
      lastX = e.clientX;
      lastY = e.clientY;
      update();
    };
    const onUp = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d || e.pointerId !== d.pointerId) return;
      dragRef.current = null;
      if (!d.started) {
        setDrag(null);
        return;
      }
      const sc = content();
      const dx = e.clientX - d.startX;
      const dy = e.clientY - d.startY + ((sc?.scrollTop ?? 0) - d.startScroll);
      const m = info(d.widget);
      const next =
        d.kind === "move"
          ? moveTo(d.base, d.widget, d.origin.x + dx / d.colPitch, d.origin.y + dy / PITCH)
          : resizeTo(
              d.base,
              d.widget,
              d.edge === "s" ? d.origin.w : (d.origin.w * d.colPitch + dx) / d.colPitch,
              d.edge === "e" ? d.origin.h : (d.origin.h * PITCH + dy) / PITCH,
              m?.minW ?? 1,
            );
      setDrag(null);
      setPreview(null);
      setDelta({ dx: 0, dy: 0 });
      const it = next.find((i) => i.widget === d.widget)!;
      if (!same(next, d.base)) commit(next, describe(m?.title ?? d.widget, it, m?.sizes, d.kind));
    };
    const onCancel = (e: PointerEvent) => {
      if (dragRef.current && e.pointerId === dragRef.current.pointerId) cancelDrag();
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    raf = requestAnimationFrame(autoScroll);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      cancelAnimationFrame(raf);
    };
  }, [commit, info]);

  /* ---------------------------------------------------------------- phone reorder (drag handle) */

  const [phoneDrag, setPhoneDrag] = useState<string | null>(null);
  useEffect(() => {
    if (!phoneDrag) return;
    let lastY = 0;
    let raf = 0;
    // The drop index is the number of other tiles whose middle is above the pointer. Layout
    // positions (offsetTop), not the animated ones, so a tile mid-animation doesn't flicker.
    const place = () => {
      const tiles = [...(gridRef.current?.querySelectorAll<HTMLElement>("[data-tile]") ?? [])].filter(
        (el) => el.dataset.tile !== phoneDrag,
      );
      const index = tiles.filter((el) => {
        const top = (el.offsetParent as HTMLElement | null)?.getBoundingClientRect().top ?? 0;
        return top + el.offsetTop + el.offsetHeight / 2 < lastY;
      }).length;
      const next = moveIndex(itemsRef.current, phoneDrag, index);
      if (!same(next, itemsRef.current)) {
        setItems(next);
        itemsRef.current = next;
      }
    };
    const onMove = (e: PointerEvent) => {
      lastY = e.clientY;
      place();
    };
    const autoScroll = () => {
      const sc = content();
      if (sc && lastY) {
        const r = sc.getBoundingClientRect();
        const zone = 64;
        const v =
          lastY > r.bottom - zone ? lastY - (r.bottom - zone) : lastY < r.top + zone ? lastY - (r.top + zone) : 0;
        if (v) {
          sc.scrollTop += Math.round(v / 4);
          place();
        }
      }
      raf = requestAnimationFrame(autoScroll);
    };
    const onUp = (e: PointerEvent) => {
      lastY = e.clientY;
      place();
      const l = stack(itemsRef.current);
      const i = l.findIndex((x) => x.widget === phoneDrag);
      commit(l, `${info(phoneDrag)?.title} moved to position ${i + 1} of ${l.length}.`);
      setPhoneDrag(null);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    raf = requestAnimationFrame(autoScroll);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      cancelAnimationFrame(raf);
    };
  }, [phoneDrag, commit, info]);

  // FLIP for the phone list (its tiles have natural heights, so they can't use left/top transitions).
  const rects = useRef(new Map<string, number>());
  useLayoutEffect(() => {
    if (!phone || !gridRef.current) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const next = new Map<string, number>();
    gridRef.current.querySelectorAll<HTMLElement>("[data-tile]").forEach((el) => {
      const top = el.offsetTop;
      next.set(el.dataset.tile!, top);
      const prev = rects.current.get(el.dataset.tile!);
      if (prev === undefined || reduce || Math.abs(prev - top) < 1) return;
      el.animate([{ transform: `translateY(${prev - top}px)` }, { transform: "none" }], {
        duration: 220,
        easing: EASE,
      });
    });
    rects.current = next;
  });

  /* ---------------------------------------------------------------- keyboard on a tile */

  const onTileKey = (e: React.KeyboardEvent, widget: string) => {
    if (e.target !== e.currentTarget) return;
    const i = info(widget);
    const cur = itemsRef.current.find((x) => x.widget === widget);
    if (!i || !cur) return;
    if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      remove(widget);
      return;
    }
    const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!dir) return;
    e.preventDefault();
    if (phone) {
      if (!dir[1]) return;
      const l = stack(itemsRef.current);
      const at = l.findIndex((x) => x.widget === widget);
      const to = Math.max(0, Math.min(l.length - 1, at + dir[1]));
      if (to !== at) commit(moveIndex(l, widget, to), `${i.title} moved to position ${to + 1} of ${l.length}.`);
      return;
    }
    if (e.shiftKey) {
      const next = resizeTo(itemsRef.current, widget, cur.w + dir[0], cur.h + dir[1], i.minW);
      const it = next.find((x) => x.widget === widget)!;
      if (it.w === cur.w && it.h === cur.h) setAnnounce(limitMessage(i.title, it, i.minW));
      else commit(next, describe(i.title, it, i.sizes, "resize"));
    } else {
      const next = nudge(itemsRef.current, widget, dir[0], dir[1]);
      const it = next.find((x) => x.widget === widget)!;
      if (same(next, itemsRef.current)) setAnnounce(`${i.title} can't move further that way.`);
      else commit(next, describe(i.title, it, i.sizes, "move"));
    }
  };

  /* ---------------------------------------------------------------- render */

  const nodeFor = (it: GridItem) => {
    const i = info(it.widget);
    const size = displaySize(i?.sizes ?? ["M"], device, it, phone ? desktop : shown);
    return variants?.[it.widget]?.[size] ?? tiles[it.widget] ?? <Pending title={i?.title ?? it.widget} />;
  };

  const height = (bottom(shown) + (drag ? Math.max(2, drag.origin.h) : 0)) * PITCH - GAP;
  const reduceMotion = "motion-reduce:transition-none";

  return (
    <>
      <div className="flex items-start justify-between gap-4">
        {intro}
        {!editing && (
          <button
            type="button"
            onClick={enter}
            aria-label="Edit dashboard"
            title="Edit dashboard (E)"
            className="text-muted hover:text-text hover:bg-chip-hover mt-1 grid h-9 w-9 rounded-full shrink-0 cursor-pointer place-items-center transition-[background-color,color] duration-150 ease-out"
          >
            <Pencil size={15} strokeWidth={1.75} aria-hidden />
          </button>
        )}
      </div>

      {editing && (
        <div
          id="dashboard-edit-bar"
          data-glass=""
          className="bg-card border-border animate-in rounded-card sticky top-0 z-20 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border px-4 py-3"
        >
          <p className="text-muted m-0 min-w-0 text-[13px] leading-snug">
            <span className="text-text">Editing the {phone ? "phone" : "desktop"} layout.</span>{" "}
            {phone
              ? "Drag the handle or use the arrow keys to reorder."
              : "Drag a widget to move it, drag its edge or corner to resize. Arrow keys move, Shift and arrow keys resize."}
          </p>
          <div className="ml-auto flex shrink-0 items-center gap-2">
            <span className="lbl text-right empty:hidden" aria-hidden>
              {status === "saving" ? "Saving…" : status === "saved" ? "Saved" : ""}
            </span>
            <PillButton variant="ghost" size="sm" onClick={() => setConfirmReset(true)}>
              <RotateCcw size={13} aria-hidden /> Reset
            </PillButton>
            <PillButton variant="primary" size="sm" onClick={() => void leave()}>
              <Check size={14} aria-hidden /> Done
            </PillButton>
          </div>
        </div>
      )}

      <div className="relative">
        {phone || !editing ? (
          /* ---------------- view mode (CSS grid) and the phone list ---------------- */
          <div
            ref={gridRef}
            className={cn(
              "flex flex-col gap-4",
              !phone && "md:grid md:grid-cols-12 md:[grid-auto-rows:minmax(48px,auto)]",
            )}
          >
            {list.map((it) => {
              const i = info(it.widget);
              if (!i) return null;
              const style = phone
                ? undefined
                : ({
                    gridColumn: `${it.x + 1} / span ${it.w}`,
                    gridRow: `${it.y + 1} / span ${it.h}`,
                  } as React.CSSProperties);
              return (
                <div
                  key={it.widget}
                  data-tile={it.widget}
                  style={style}
                  tabIndex={editing ? 0 : undefined}
                  aria-roledescription={editing ? "movable widget" : undefined}
                  aria-label={editing ? `${i.title}. Arrow up or down to reorder, Delete to remove.` : undefined}
                  onKeyDown={editing ? (e) => onTileKey(e, it.widget) : undefined}
                  className={cn(
                    "relative flex min-w-0 scroll-mt-28 flex-col [&>*]:flex-1",
                    !phone && "max-md:min-h-[160px]",
                    editing && "rounded-card outline-offset-4",
                    phoneDrag === it.widget && "z-10",
                    fresh === it.widget && "fresh-tile",
                  )}
                >
                  {editing ? (
                    <>
                      <div className="pointer-events-none flex flex-1 flex-col select-none [&>*]:flex-1" inert>
                        {nodeFor(it)}
                      </div>
                      <EditFrame active={phoneDrag === it.widget} />
                      <button
                        type="button"
                        data-drag-handle
                        aria-label={`Reorder ${i.title}`}
                        title="Drag to reorder"
                        tabIndex={-1}
                        onPointerDown={(e) => {
                          if (e.button !== 0) return;
                          e.preventDefault();
                          setPhoneDrag(it.widget);
                        }}
                        className="bg-chip border-border-strong text-text-soft absolute -top-3.5 left-1/2 rounded-full grid h-7 w-14 -translate-x-1/2 cursor-grab touch-none place-items-center border"
                      >
                        <GripHorizontal size={15} aria-hidden />
                      </button>
                      <RemoveButton title={i.title} onClick={() => remove(it.widget)} />
                    </>
                  ) : (
                    nodeFor(it)
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          /* ---------------- desktop edit mode (absolute, fixed rows) ---------------- */
          <div
            ref={gridRef}
            className="relative transition-[height] duration-[240ms] motion-reduce:transition-none"
            style={{ height: Math.max(height, pxHeight(MIN_H)), transitionTimingFunction: EASE }}
          >
            <Guides visible={!!drag} rows={Math.ceil((height + GAP) / PITCH)} />
            {drag?.kind === "move" && preview && <Placeholder it={preview.find((p) => p.widget === drag.widget)!} />}
            {shown.map((it) => {
              const i = info(it.widget);
              if (!i) return null;
              const mine = drag?.widget === it.widget;
              const moving = mine && drag.kind === "move";
              const resizing = mine && drag.kind === "resize";
              const at = moving ? drag.origin : it;
              const size = displaySize(i.sizes, device, it, shown);
              return (
                <div
                  key={it.widget}
                  data-tile={it.widget}
                  tabIndex={0}
                  aria-roledescription="movable widget"
                  aria-label={`${i.title}, ${it.w} columns by ${it.h} rows, ${SIZE_NAME[size].toLowerCase()}. Arrow keys move, Shift and arrow keys resize, Delete removes.`}
                  onKeyDown={(e) => onTileKey(e, it.widget)}
                  onPointerDown={(e) => begin(e, it.widget, "move")}
                  className={cn(
                    "group/tile rounded-card absolute flex scroll-mt-28 flex-col outline-offset-4 select-none [&>*]:flex-1",
                    moving ? "z-30 cursor-grabbing" : "cursor-grab",
                    resizing && "z-30",
                    fresh === it.widget && "fresh-tile",
                    !moving && reduceMotion,
                  )}
                  style={{
                    left: moving ? `calc(${colCalc(at.x)} + ${delta.dx}px)` : colCalc(at.x),
                    top: moving ? at.y * PITCH + delta.dy : at.y * PITCH,
                    width: widthCalc(at.w),
                    height: pxHeight(at.h),
                    transitionProperty: moving ? "none" : "left, top, width, height, transform, box-shadow",
                    transitionDuration: "240ms",
                    transitionTimingFunction: EASE,
                    transform: moving ? "scale(1.015)" : undefined,
                    touchAction: "pan-y",
                  }}
                >
                  <div
                    className="rounded-card pointer-events-none flex min-h-0 flex-1 flex-col overflow-hidden [&>*]:flex-1"
                    inert
                  >
                    {nodeFor(it)}
                  </div>
                  <EditFrame active={mine} />
                  <span
                    data-drag-handle
                    aria-hidden
                    className="bg-chip border-border-strong text-text-soft absolute -top-3 left-1/2 rounded-full hidden h-6 w-12 -translate-x-1/2 touch-none place-items-center border [@media(hover:none)]:grid"
                  >
                    <GripHorizontal size={14} aria-hidden />
                  </span>
                  <RemoveButton
                    title={i.title}
                    onClick={() => remove(it.widget)}
                    className="[@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-focus-within/tile:opacity-100 [@media(hover:hover)]:group-hover/tile:opacity-100"
                  />
                  <ResizeGrips onDown={(e, edge) => begin(e, it.widget, "resize", edge)} />
                  {resizing && (
                    <span className="bg-text text-ground num rounded-chip absolute bottom-3 left-3 px-2 py-0.5 font-mono text-[12px]">
                      {it.w} × {it.h}, {SIZE_NAME[size]}
                    </span>
                  )}
                </div>
              );
            })}
            {resizingGhost(drag, delta)}
          </div>
        )}

        {!editing && items.length === 0 && (
          <div data-card="" className="bg-card border-border rounded-card flex flex-col items-start gap-3 border px-5 py-4">
            <span className="text-muted text-sm">Your dashboard is empty. Add widgets to switch modules on.</span>
            <PillButton variant="soft" size="sm" onClick={enter}>
              <Pencil size={13} aria-hidden /> Edit dashboard
            </PillButton>
          </div>
        )}
      </div>

      {editing && <Tray missing={missing} onAdd={addWidget} />}

      <p aria-live="polite" className="sr-only">
        {announce}
      </p>

      <ToastBar
        toast={toast}
        onClose={() => setToast(null)}
        onUndo={(prev) => {
          commit(prev, "Undone.");
          setToast(null);
        }}
        onRetry={() => {
          setToast(null);
          void flush();
        }}
      />

      <ConfirmDialog
        open={confirmReset}
        title="Reset to default"
        text={`Restore the default ${device} layout? It replaces your current arrangement and switches every module on. No data is deleted.`}
        confirmLabel="Reset"
        onClose={() => setConfirmReset(false)}
        onConfirm={() => {
          const before = itemsRef.current;
          commit(defaultLayout(device), "Default layout restored.");
          setToast({ text: "Default layout restored.", undo: before });
          setConfirmReset(false);
        }}
      />
    </>
  );
}

/* ------------------------------------------------------------------ helpers */

function same(a: GridItem[], b: GridItem[]) {
  if (a.length !== b.length) return false;
  return a.every((i) => {
    const o = b.find((p) => p.widget === i.widget);
    return !!o && o.x === i.x && o.y === i.y && o.w === i.w && o.h === i.h;
  });
}

function describe(title: string, it: GridItem, sizes: Size[] | undefined, kind: "move" | "resize") {
  if (kind === "resize")
    return `${title} is ${it.w} columns by ${it.h} rows, ${SIZE_NAME[displaySize(sizes ?? ["M"], "desktop", it, [])].toLowerCase()}.`;
  return `${title} moved to column ${it.x + 1}, row ${it.y + 1}.`;
}

function limitMessage(title: string, it: GridItem, minW: number) {
  if (it.w <= minW) return `${title} is at its smallest width.`;
  if (it.h <= MIN_H) return `${title} is at its smallest height.`;
  if (it.h >= MAX_H) return `${title} is at its largest height.`;
  return `${title} can't grow further that way.`;
}

function resizingGhost(drag: Drag | null, delta: { dx: number; dy: number }) {
  if (!drag || drag.kind !== "resize") return null;
  const o = drag.origin;
  const w = drag.edge === "s" ? 0 : delta.dx;
  const h = drag.edge === "e" ? 0 : delta.dy;
  return (
    <div
      aria-hidden
      className="border-muted rounded-card pointer-events-none absolute z-40 border border-dashed"
      style={{
        left: colCalc(o.x),
        top: o.y * PITCH,
        width: `max(48px, calc(${widthCalc(o.w)} + ${w}px))`,
        height: Math.max(ROW_UNIT, pxHeight(o.h) + h),
      }}
    />
  );
}

/** Subtle outline around a tile in edit mode; brighter on hover, focus and while dragged. */
function EditFrame({ active }: { active?: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        "rounded-card pointer-events-none absolute inset-0 border transition-colors duration-150 ease-out",
        active
          ? "border-accent"
          : "border-border-strong group-hover/tile:border-muted group-focus-visible/tile:border-transparent",
      )}
    />
  );
}

function RemoveButton({ title, onClick, className }: { title: string; onClick: () => void; className?: string }) {
  return (
    <button
      type="button"
      data-remove
      aria-label={`Remove ${title}`}
      title={`Remove ${title}`}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={onClick}
      className={cn(
        "bg-chip border-border-strong text-muted hover:text-text absolute -top-2.5 -right-2.5 z-10 grid h-7 w-7 rounded-full cursor-pointer place-items-center border transition-[background-color,color,opacity] duration-150 ease-out hover:bg-chip-hover",
        className,
      )}
    >
      <X size={14} aria-hidden />
    </button>
  );
}

/** Right edge, bottom edge and the corner. The corner shows a small mark; the edges show on hover. */
function ResizeGrips({ onDown }: { onDown: (e: React.PointerEvent, edge: Drag["edge"]) => void }) {
  return (
    <>
      <span
        data-resize
        aria-hidden
        onPointerDown={(e) => {
          e.stopPropagation();
          onDown(e, "e");
        }}
        className="absolute top-6 -right-1.5 bottom-6 w-3 cursor-ew-resize touch-none"
      >
        <span className="bg-muted absolute top-1/2 left-1/2 h-8 w-[3px] -translate-x-1/2 -translate-y-1/2 rounded-full opacity-0 transition-opacity duration-150 group-hover/tile:opacity-60" />
      </span>
      <span
        data-resize
        aria-hidden
        onPointerDown={(e) => {
          e.stopPropagation();
          onDown(e, "s");
        }}
        className="absolute right-6 -bottom-1.5 left-6 h-3 cursor-ns-resize touch-none"
      >
        <span className="bg-muted absolute top-1/2 left-1/2 h-[3px] w-8 -translate-x-1/2 -translate-y-1/2 rounded-full opacity-0 transition-opacity duration-150 group-hover/tile:opacity-60" />
      </span>
      <span
        data-resize
        aria-hidden
        title="Drag to resize"
        onPointerDown={(e) => {
          e.stopPropagation();
          onDown(e, "se");
        }}
        className="absolute -right-1 -bottom-1 grid h-7 w-7 cursor-nwse-resize touch-none place-items-center"
      >
        <svg
          width="12"
          height="12"
          viewBox="0 0 12 12"
          aria-hidden
          className="text-muted group-hover/tile:text-text transition-colors"
        >
          <path
            d="M11 4.5V11H4.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </span>
    </>
  );
}

function Placeholder({ it }: { it: GridItem }) {
  return (
    <div
      aria-hidden
      className="bg-card/60 border-border-strong rounded-card pointer-events-none absolute border border-dashed transition-[left,top,width,height] duration-[240ms] motion-reduce:transition-none"
      style={{
        left: colCalc(it.x),
        top: it.y * PITCH,
        width: widthCalc(it.w),
        height: pxHeight(it.h),
        transitionTimingFunction: EASE,
      }}
    />
  );
}

/** Faint column guides while dragging or resizing. */
function Guides({ visible, rows }: { visible: boolean; rows: number }) {
  return (
    <div
      aria-hidden
      className={cn(
        "pointer-events-none absolute inset-0 grid grid-cols-12 gap-4 transition-opacity duration-200",
        visible ? "opacity-100" : "opacity-0",
      )}
      style={{ minHeight: rows * PITCH - GAP }}
    >
      {Array.from({ length: GRID_COLS }, (_, i) => (
        <span key={i} className="bg-card/40 rounded-inner" />
      ))}
    </div>
  );
}

function Pending({ title }: { title: string }) {
  return (
    <div data-card="" className="bg-card border-border rounded-card flex flex-col gap-2 border p-5">
      <span className="tile-title">{title}</span>
      <span className="text-muted text-[13px]">Loading…</span>
    </div>
  );
}

/** Widgets that are not on the dashboard, under the grid in edit mode. One click adds. */
function Tray({ missing, onAdd }: { missing: TileInfo[]; onAdd: (id: string) => void }) {
  return (
    <section aria-labelledby="add-widgets" className="flex flex-col gap-3 pt-2">
      <h2 id="add-widgets" className="text-text m-0 text-[15px] font-medium">
        Add widgets
      </h2>
      {missing.length === 0 ? (
        <p className="text-muted m-0 text-[13px]">
          Every widget is on your dashboard. Remove one with × to switch its module off.
        </p>
      ) : (
        <ul className="m-0 grid list-none gap-3 p-0 sm:grid-cols-2 xl:grid-cols-4">
          {missing.map((w) => (
            <li key={w.id}>
              <button
                type="button"
                onClick={() => onAdd(w.id)}
                aria-label={`Add ${w.title}`}
                className="group border-border-strong hover:bg-card-hover hover:border-muted rounded-card flex h-full w-full cursor-pointer items-start gap-3 border border-dashed p-4 text-left transition-[background-color,border-color] duration-150 ease-out"
              >
                <span className="bg-chip text-text-soft group-hover:text-text grid h-8 w-8 rounded-full shrink-0 place-items-center transition-colors duration-150">
                  <Plus size={15} aria-hidden />
                </span>
                <span className="flex min-w-0 flex-col gap-1">
                  <span className="text-text text-[14px] font-medium">{w.title}</span>
                  <span className="text-muted text-[13px] leading-snug">{w.description}</span>
                  <span className="text-faint text-xs leading-snug">
                    {w.needs ? `Needs ${w.needs}.` : `Switches on: ${w.switchesOn}.`}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function ToastBar({
  toast,
  onClose,
  onUndo,
  onRetry,
}: {
  toast: Toast;
  onClose: () => void;
  onUndo: (prev: GridItem[]) => void;
  onRetry: () => void;
}) {
  useEffect(() => {
    if (!toast || toast.retry) return;
    const id = setTimeout(onClose, 7000);
    return () => clearTimeout(id);
  }, [toast, onClose]);
  return (
    <div aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-6 z-50 flex justify-center px-4">
      {toast && (
        <div
          role="status"
          className="bg-card border-border-strong toast-in rounded-card shadow-overlay pointer-events-auto flex max-w-[560px] items-center gap-3 border py-2.5 pr-2.5 pl-4 text-[13px] leading-snug"
        >
          <span className="text-text-soft min-w-0">{toast.text}</span>
          {toast.undo && (
            <PillButton variant="soft" size="sm" onClick={() => onUndo(toast.undo!)} className="shrink-0">
              Undo
            </PillButton>
          )}
          {toast.retry && (
            <PillButton variant="soft" size="sm" onClick={onRetry} className="shrink-0">
              Try again
            </PillButton>
          )}
          <button
            type="button"
            aria-label="Dismiss"
            onClick={onClose}
            className="text-muted hover:text-text hover:bg-chip-hover grid h-7 w-7 shrink-0 rounded-full cursor-pointer place-items-center transition-[background-color,color] duration-150"
          >
            <X size={14} aria-hidden />
          </button>
        </div>
      )}
    </div>
  );
}
