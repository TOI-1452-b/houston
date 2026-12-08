"use client";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { GripVertical, Plus, X } from "lucide-react";
import { cn } from "@/lib/cn";
import { PillButton } from "@/components/ui/primitives";
import { ConfirmDialog, Dialog } from "./Dialog";
import { saveDashboardAction, setDeviceAction } from "./actions";
import {
  GRID_COLS,
  SIZES,
  addEntry,
  defaultLayout,
  moveEntry,
  packRows,
  removeEntry,
  resizeEntry,
  rowMinHeight,
  type Device,
  type LayoutEntry,
  type Size,
  type WidgetMeta,
} from "./layout-model";

export type TileInfo = {
  id: string;
  title: string;
  description: string;
  sizes: Size[];
  heights: number[];
  switchesOn: string;
  needs: string | null;
  removeMessage: string;
};

type Props = {
  device: Device;
  layout: LayoutEntry[];
  edit: boolean;
  /** Each widget on the dashboard rendered at its current size. */
  tiles: Record<string, React.ReactNode>;
  /** Edit mode only: every widget rendered at every size it supports. */
  variants: Record<string, Partial<Record<Size, React.ReactNode>>> | null;
  infos: TileInfo[];
};

const PHONE_QUERY = "(max-width: 767px)";

export function Dashboard({ device, layout, edit, tiles, variants, infos }: Props) {
  const router = useRouter();
  const [draft, setDraft] = useState(layout);
  const [lib, setLib] = useState(false);
  const [confirm, setConfirm] = useState<null | { kind: "remove"; widget: string } | { kind: "reset" }>(null);
  const [announce, setAnnounce] = useState("");
  const [dragging, setDragging] = useState<string | null>(null);
  const [saving, startSave] = useTransition();
  const gridRef = useRef<HTMLDivElement>(null);

  // Server layout changed (refresh, Done, other device): reset the draft when not editing.
  const [seen, setSeen] = useState(layout);
  if (seen !== layout) {
    setSeen(layout);
    if (!edit) setDraft(layout);
  }
  const [wasEdit, setWasEdit] = useState(edit);
  if (wasEdit !== edit) {
    setWasEdit(edit);
    setDraft(layout);
  }

  const items = edit ? draft : layout;
  const packed = packRows(items);
  const info = (id: string) => infos.find((i) => i.id === id);
  const metas: WidgetMeta[] = infos.map((i) => ({ id: i.id, sizes: i.sizes, heights: i.heights }));

  /* ---------- Keep the layout in sync with the window width ---------- */
  useEffect(() => {
    if (edit) return;
    const mq = window.matchMedia(PHONE_QUERY);
    const sync = () => {
      const want: Device = mq.matches ? "phone" : "desktop";
      if (want !== device) void setDeviceAction(want);
    };
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, [device, edit]);

  /* ---------- Refresh numbers every 60 s without a reload ---------- */
  useEffect(() => {
    if (edit) return;
    const id = setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, 60_000);
    const onVis = () => document.visibilityState === "visible" && router.refresh();
    document.addEventListener("visibilitychange", onVis);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [edit, router]);

  /* ---------- Shortcut E opens edit mode ---------- */
  useEffect(() => {
    if (edit) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "e" && e.key !== "E") return;
      if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      if (document.querySelector("dialog[open], [role=dialog]")) return;
      e.preventDefault();
      router.push("/?edit=1", { scroll: false });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [edit, router]);

  /* ---------- 200 ms FLIP animation for every layout change ---------- */
  const rects = useRef(new Map<string, DOMRect>());
  useLayoutEffect(() => {
    const grid = gridRef.current;
    if (!grid) return;
    const origin = grid.getBoundingClientRect();
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const next = new Map<string, DOMRect>();
    grid.querySelectorAll<HTMLElement>("[data-tile]").forEach((el) => {
      const r = el.getBoundingClientRect();
      const rel = new DOMRect(r.left - origin.left, r.top - origin.top, r.width, r.height);
      next.set(el.dataset.tile!, rel);
      const prev = rects.current.get(el.dataset.tile!);
      if (!prev || reduce) return;
      const dx = prev.left - rel.left;
      const dy = prev.top - rel.top;
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1 && Math.abs(prev.width - rel.width) < 1) return;
      el.animate(
        [
          { transform: `translate(${dx}px, ${dy}px)`, width: `${prev.width}px` },
          { transform: "translate(0, 0)", width: `${rel.width}px` },
        ],
        { duration: 200, easing: "cubic-bezier(.2,.7,.3,1)" },
      );
    });
    rects.current = next;
  });

  /* ---------- Edit operations ---------- */
  const apply = useCallback(
    (fn: (l: LayoutEntry[]) => LayoutEntry[], message?: string) => {
      setDraft((l) => {
        try {
          return fn(l);
        } catch {
          return l;
        }
      });
      if (message) setAnnounce(message);
    },
    [],
  );

  const move = (widget: string, delta: number) => {
    const i = draft.findIndex((e) => e.widget === widget);
    const to = Math.max(0, Math.min(draft.length - 1, i + delta));
    if (to === i) return;
    apply((l) => moveEntry(l, widget, { index: to }), `${info(widget)?.title} moved to position ${to + 1} of ${draft.length}.`);
  };

  const onHandleKey = (e: React.KeyboardEvent, widget: string) => {
    const back = e.key === "ArrowLeft" || e.key === "ArrowUp";
    const fwd = e.key === "ArrowRight" || e.key === "ArrowDown";
    if (!back && !fwd) return;
    e.preventDefault();
    move(widget, back ? -1 : 1);
  };

  // Pointer drag on the handle: the layout reorders live under the pointer. Listeners sit on
  // the window because reordering moves the handle's DOM node, which drops pointer capture.
  const draftRef = useRef(draft);
  useEffect(() => {
    draftRef.current = draft;
  }, [draft]);
  const onHandleDown = (e: React.PointerEvent, widget: string) => {
    if (e.button !== 0) return;
    e.preventDefault();
    setDragging(widget);
  };
  useEffect(() => {
    if (!dragging) return;
    const onMove = (e: PointerEvent) => {
      const hit = document
        .elementsFromPoint(e.clientX, e.clientY)
        .map((el) => (el as HTMLElement).closest<HTMLElement>("[data-tile]"))
        .find((el) => el && el.dataset.tile !== dragging);
      if (!hit) return;
      const target = hit.dataset.tile!;
      const r = hit.getBoundingClientRect();
      const singleColumn = window.matchMedia(PHONE_QUERY).matches;
      const after = singleColumn ? e.clientY > r.top + r.height / 2 : e.clientX > r.left + r.width / 2;
      setDraft((l) => {
        const without = l.filter((x) => x.widget !== dragging);
        const index = without.findIndex((x) => x.widget === target) + (after ? 1 : 0);
        if (l.findIndex((x) => x.widget === dragging) === index) return l;
        return moveEntry(l, dragging, { index });
      });
    };
    const onUp = () => {
      const l = draftRef.current;
      const i = l.findIndex((x) => x.widget === dragging);
      setAnnounce(`${infos.find((x) => x.id === dragging)?.title} dropped at position ${i + 1} of ${l.length}.`);
      setDragging(null);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
  }, [dragging, infos]);

  const done = () =>
    startSave(async () => {
      await saveDashboardAction(device, draft);
      router.replace("/", { scroll: false });
    });
  const cancel = () => router.replace("/", { scroll: false });

  // Esc leaves edit mode when no dialog is open.
  useEffect(() => {
    if (!edit) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !document.querySelector("dialog[open]")) cancel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const nodeFor = (e: LayoutEntry) => variants?.[e.widget]?.[e.size] ?? tiles[e.widget] ?? null;
  const missing = infos.filter((i) => !draft.some((e) => e.widget === i.id));
  const confirmInfo = confirm?.kind === "remove" ? info(confirm.widget) : null;

  return (
    <>
      {edit && (
        <div className="bg-ground/95 sticky top-0 z-10 -mx-2 -my-2 flex flex-wrap items-center justify-between gap-3 rounded-[20px] px-2 py-2 backdrop-blur-sm">
          <div className="flex flex-col">
            <span className="lbl text-text">Editing dashboard</span>
            <span className="text-muted text-xs">
              {device === "phone" ? "Phone layout" : "Desktop layout"} · drag the handle or use the arrow keys to move
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <PillButton variant="soft" size="sm" onClick={() => setLib(true)}>
              <Plus size={14} aria-hidden /> Add widget
            </PillButton>
            <PillButton variant="ghost" size="sm" onClick={() => setConfirm({ kind: "reset" })}>
              Reset to default
            </PillButton>
            <PillButton variant="outline" size="sm" onClick={cancel}>
              Cancel
            </PillButton>
            <PillButton variant="primary" size="sm" onClick={done} disabled={saving}>
              {saving ? "Saving" : "Done"}
            </PillButton>
          </div>
        </div>
      )}

      <div className="relative">
        {edit && (
          <div aria-hidden className="pointer-events-none absolute inset-0 hidden grid-cols-12 gap-4 md:grid">
            {Array.from({ length: GRID_COLS }, (_, i) => (
              <span key={i} className="rounded-[14px] border border-dashed border-[#22221f]" />
            ))}
          </div>
        )}
        <div ref={gridRef} className="relative grid grid-cols-1 gap-4 md:grid-cols-12">
          {packed.map((e) => {
            const i = info(e.widget);
            if (!i) return null;
            return (
              <div
                key={e.widget}
                data-tile={e.widget}
                className={cn(
                  "relative col-span-full flex min-w-0 flex-col md:[grid-column:span_var(--span)_/_span_var(--span)] [&>*]:flex-1",
                  dragging === e.widget && "z-[5] opacity-80",
                )}
                style={{ "--span": e.span, minHeight: rowMinHeight(e.rowHeight) } as React.CSSProperties}
              >
                {edit ? (
                  <div
                    className={cn(
                      "flex flex-1 flex-col gap-2 rounded-[28px] border border-dashed border-[#4a4a44] p-1.5",
                      dragging === e.widget && "border-text bg-card border-solid",
                    )}
                  >
                    <div className="flex items-center justify-between gap-2 pr-0.5 pl-0.5">
                      <button
                        type="button"
                        aria-label={`Move ${i.title}. Use arrow keys.`}
                        aria-roledescription="drag handle"
                        onPointerDown={(ev) => onHandleDown(ev, e.widget)}
                        onKeyDown={(ev) => onHandleKey(ev, e.widget)}
                        className={cn(
                          "bg-chip text-text hover:bg-[#2A2A28] grid h-8 w-8 shrink-0 touch-none place-items-center rounded-full",
                          dragging === e.widget ? "cursor-grabbing" : "cursor-grab",
                        )}
                      >
                        <GripVertical size={15} aria-hidden />
                      </button>
                      <span className="lbl text-text-soft min-w-0 flex-1 truncate">{i.title}</span>
                      <div className="flex shrink-0 items-center gap-1">
                        <div role="group" aria-label={`Size of ${i.title}`} className="bg-ground/90 flex rounded-full p-0.5">
                          {SIZES.filter((s) => i.sizes.includes(s)).map((s) => (
                            <button
                              key={s}
                              type="button"
                              aria-pressed={e.size === s}
                              aria-label={`Size ${s}`}
                              onClick={() => apply((l) => resizeEntry(l, metas, device, e.widget, s), `${i.title} is now size ${s}.`)}
                              className={cn(
                                "h-7 min-w-7 cursor-pointer rounded-full px-2 font-mono text-[11px] transition-colors",
                                e.size === s ? "bg-text text-ground" : "text-muted hover:text-text",
                              )}
                            >
                              {s}
                            </button>
                          ))}
                        </div>
                        {i.heights.length > 1 && (
                          <button
                            type="button"
                            aria-label={`Height of ${i.title}: ${e.rows === 2 ? "tall" : "normal"}`}
                            aria-pressed={e.rows === 2}
                            onClick={() =>
                              apply((l) => resizeEntry(l, metas, device, e.widget, e.size, e.rows === 2 ? 1 : 2))
                            }
                            className={cn(
                              "h-7 cursor-pointer rounded-full px-2.5 font-mono text-[11px]",
                              e.rows === 2 ? "bg-text text-ground" : "bg-ground/90 text-muted hover:text-text",
                            )}
                          >
                            {e.rows === 2 ? "2×" : "1×"}
                          </button>
                        )}
                        <button
                          type="button"
                          aria-label={`Remove ${i.title}`}
                          onClick={() => setConfirm({ kind: "remove", widget: e.widget })}
                          className="bg-chip text-muted hover:text-accent grid h-8 w-8 shrink-0 cursor-pointer place-items-center rounded-full"
                        >
                          <X size={15} aria-hidden />
                        </button>
                      </div>
                    </div>
                    <div className="pointer-events-none flex flex-1 flex-col opacity-60 select-none [&>*]:flex-1" inert>
                      {nodeFor(e)}
                    </div>
                  </div>
                ) : (
                  nodeFor(e)
                )}
              </div>
            );
          })}
          {edit && (
            <button
              type="button"
              onClick={() => setLib(true)}
              className="border-border-strong text-muted hover:text-text hover:bg-card col-span-full flex min-h-[120px] cursor-pointer items-center justify-center gap-2 rounded-[24px] border border-dashed font-mono text-[11px] tracking-[0.1em] uppercase transition-colors"
            >
              <Plus size={14} aria-hidden /> Add widget
            </button>
          )}
        </div>
        {!edit && items.length === 0 && (
          <div className="bg-card border-border flex flex-col items-start gap-3 rounded-[24px] border p-7">
            <span className="text-muted text-sm">Your dashboard is empty. Add widgets to switch modules on.</span>
            <PillButton variant="soft" size="sm" onClick={() => router.push("/?edit=1", { scroll: false })}>
              Edit dashboard
            </PillButton>
          </div>
        )}
      </div>

      <p aria-live="polite" className="sr-only">
        {announce}
      </p>

      {edit && (
        <Dialog open={lib} onClose={() => setLib(false)} label="Add widget" className="w-[min(760px,calc(100vw-32px))]">
          <div className="flex max-h-[80dvh] flex-col">
            <div className="border-border flex items-center justify-between border-b px-6 py-4">
              <span className="lbl text-text">Add widget</span>
              <button
                type="button"
                aria-label="Close"
                onClick={() => setLib(false)}
                className="text-muted hover:text-text grid h-8 w-8 cursor-pointer place-items-center rounded-full"
              >
                <X size={16} aria-hidden />
              </button>
            </div>
            <div className="min-h-0 overflow-y-auto overscroll-contain p-4">
              {missing.length === 0 ? (
                <p className="text-muted m-0 p-4 text-sm">Every widget is already on your dashboard.</p>
              ) : (
                <ul className="m-0 grid list-none gap-3 p-0 sm:grid-cols-2">
                  {missing.map((w) => {
                    const preview = variants?.[w.id]?.[w.sizes[0]];
                    return (
                      <li key={w.id} className="bg-inner flex flex-col gap-3 rounded-[20px] p-4">
                        <div aria-hidden className="relative h-[130px] overflow-hidden rounded-[16px]">
                          <div
                            inert
                            className="pointer-events-none absolute top-0 left-0 flex h-[260px] w-[200%] origin-top-left scale-50 flex-col [&>*]:flex-1"
                          >
                            {preview}
                          </div>
                        </div>
                        <div className="flex flex-col gap-1">
                          <span className="text-[15px] font-medium">{w.title}</span>
                          <span className="text-muted text-[13px] leading-snug">{w.description}</span>
                          <span className="text-text-soft text-xs">Switches on: {w.switchesOn}</span>
                          {w.needs && <span className="text-muted text-xs">Needs {w.needs}</span>}
                          <span className="text-faint font-mono text-[11px]">Sizes {w.sizes.join(" · ")}</span>
                        </div>
                        <PillButton
                          variant="soft"
                          size="sm"
                          className="mt-auto self-start"
                          onClick={() => {
                            apply((l) => addEntry(l, metas, device, { widget: w.id }), `${w.title} added.`);
                            setLib(false);
                            requestAnimationFrame(() =>
                              gridRef.current
                                ?.querySelector(`[data-tile="${w.id}"]`)
                                ?.scrollIntoView({ behavior: "smooth", block: "nearest" }),
                            );
                          }}
                        >
                          <Plus size={14} aria-hidden /> Add
                        </PillButton>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>
        </Dialog>
      )}

      <ConfirmDialog
        open={confirm?.kind === "remove"}
        title={confirmInfo ? `Remove ${confirmInfo.title}` : "Remove widget"}
        text={confirmInfo?.removeMessage ?? ""}
        confirmLabel="Remove"
        onClose={() => setConfirm(null)}
        onConfirm={() => {
          if (confirm?.kind === "remove") {
            const w = confirm.widget;
            apply((l) => removeEntry(l, w), `${info(w)?.title} removed. Press Done to save.`);
          }
          setConfirm(null);
        }}
      />
      <ConfirmDialog
        open={confirm?.kind === "reset"}
        title="Reset to default"
        text={`Restore the default ${device} layout from the first start? Your current arrangement is replaced when you press Done. No data is deleted.`}
        confirmLabel="Reset"
        onClose={() => setConfirm(null)}
        onConfirm={() => {
          apply(() => defaultLayout(device), "Default layout restored. Press Done to save.");
          setConfirm(null);
        }}
      />
    </>
  );
}
