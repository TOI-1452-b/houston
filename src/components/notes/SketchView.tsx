"use client";
// Sketch block: vector strokes (perfect-freehand), rendered as SVG. Mouse, touch and pen (pressure).
import { useEffect, useRef, useState } from "react";
import { NodeViewWrapper, type NodeViewProps } from "@tiptap/react";
import { Eraser, Highlighter, Lasso, PenLine, Trash2 } from "lucide-react";
import type { SketchStroke } from "@/server/notes/doc";
import { SKETCH_W, strokePath } from "@/server/notes/sketch";
import { cn } from "@/lib/cn";

export { SKETCH_W, strokePath };
// Ink colours are the user's data (stored per stroke). The first one is "ink": drawn in the text token so it
// reads on the dark and the light canvas alike.
export const SKETCH_COLORS = [
  { c: "#EDEBE6", label: "Ink" },
  { c: "#F08A6E", label: "Coral" },
  { c: "#7FA6D9", label: "Blue" },
  { c: "#8DB8A9", label: "Green" },
  { c: "#E0B567", label: "Yellow" },
];

type Tool = "pen" | "marker" | "eraser" | "lasso";

const INK = SKETCH_COLORS[0].c;
/** Display colour of a stored stroke colour (the default ink follows the mode). */
const inkFill = (c: string) => (c.toUpperCase() === INK ? "var(--color-text)" : c);
type Pt = [number, number, number];

/** Read-only SVG of strokes (also used by exports/previews). */
export function SketchSvg({ strokes, height, className }: { strokes: SketchStroke[]; height: number; className?: string }) {
  return (
    <svg viewBox={`0 0 ${SKETCH_W} ${height}`} className={className} role="img" aria-label="Sketch">
      {strokes.map((s, i) => (
        <path key={i} d={strokePath(s)} style={{ fill: inkFill(s.color) }} opacity={s.tool === "marker" ? 0.45 : 1} />
      ))}
    </svg>
  );
}

function pointInPoly(x: number, y: number, poly: [number, number][]) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function SketchView({ node, updateAttributes, deleteNode, editor }: NodeViewProps) {
  const editable = editor.isEditable;
  const attrStrokes = node.attrs.strokes as SketchStroke[];
  const attrsKey = JSON.stringify(attrStrokes);
  const [strokes, setStrokes] = useState<SketchStroke[]>(attrStrokes);
  const [synced, setSynced] = useState(attrsKey);
  const [busy, setBusy] = useState(false);
  const [tool, setTool] = useState<Tool>("pen");
  const [color, setColor] = useState(SKETCH_COLORS[0].c);
  const [current, setCurrent] = useState<SketchStroke | null>(null);
  const [lasso, setLasso] = useState<[number, number][] | null>(null);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [height, setHeight] = useState<number>(Number(node.attrs.height) || 200);
  const svg = useRef<SVGSVGElement>(null);
  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const strokesRef = useRef(strokes);

  useEffect(() => {
    strokesRef.current = strokes;
  }, [strokes]);

  if (!busy && attrsKey !== synced) {
    setSynced(attrsKey);
    setStrokes(attrStrokes);
    setSelected(new Set());
  }

  const save = (next: SketchStroke[]) => {
    setSynced(JSON.stringify(next));
    updateAttributes({ strokes: next });
  };

  const toLocal = (e: React.PointerEvent): Pt => {
    const r = svg.current!.getBoundingClientRect();
    const k = SKETCH_W / r.width;
    return [Math.round((e.clientX - r.left) * k * 10) / 10, Math.round((e.clientY - r.top) * k * 10) / 10, e.pointerType === "pen" ? Math.round(e.pressure * 100) / 100 : 0.5];
  };

  const eraseAt = (x: number, y: number) => {
    const r = 10;
    setStrokes((ss) => ss.filter((s) => !s.points.some((p) => Math.abs(p[0] - x) < r + s.size / 2 && Math.abs(p[1] - y) < r + s.size / 2)));
  };

  const inSelectionBox = (x: number, y: number) => {
    if (!selected.size) return false;
    let x0 = Infinity,
      y0 = Infinity,
      x1 = -Infinity,
      y1 = -Infinity;
    selected.forEach((i) =>
      strokes[i]?.points.forEach(([px, py]) => {
        x0 = Math.min(x0, px);
        y0 = Math.min(y0, py);
        x1 = Math.max(x1, px);
        y1 = Math.max(y1, py);
      }),
    );
    return x >= x0 - 8 && x <= x1 + 8 && y >= y0 - 8 && y <= y1 + 8;
  };

  const down = (e: React.PointerEvent) => {
    if (!editable || (e.pointerType === "mouse" && e.button !== 0)) return;
    e.preventDefault();
    (e.target as Element).setPointerCapture?.(e.pointerId);
    svg.current?.focus();
    setBusy(true);
    const p = toLocal(e);
    if (tool === "eraser") eraseAt(p[0], p[1]);
    else if (tool === "lasso") {
      if (inSelectionBox(p[0], p[1])) drag.current = { x: p[0], y: p[1], moved: false };
      else {
        setSelected(new Set());
        setLasso([[p[0], p[1]]]);
      }
    } else setCurrent({ tool, color, size: tool === "marker" ? 16 : 3.5, points: [p] });
  };

  const move = (e: React.PointerEvent) => {
    if (!busy) return;
    const p = toLocal(e);
    if (tool === "eraser") eraseAt(p[0], p[1]);
    else if (tool === "lasso") {
      if (drag.current) {
        const dx = p[0] - drag.current.x;
        const dy = p[1] - drag.current.y;
        drag.current = { x: p[0], y: p[1], moved: true };
        setStrokes((ss) => ss.map((s, i) => (selected.has(i) ? { ...s, points: s.points.map(([x, y, pr]) => [x + dx, y + dy, pr] as Pt) } : s)));
      } else setLasso((l) => (l ? [...l, [p[0], p[1]]] : l));
    } else setCurrent((c) => (c ? { ...c, points: [...c.points, p] } : c));
  };

  const up = () => {
    if (!busy) return;
    setBusy(false);
    if (tool === "eraser") save(strokesRef.current);
    else if (tool === "lasso") {
      if (drag.current) {
        if (drag.current.moved) save(strokesRef.current);
        drag.current = null;
      } else if (lasso && lasso.length > 2) {
        const sel = new Set<number>();
        strokes.forEach((s, i) => {
          const inside = s.points.filter(([x, y]) => pointInPoly(x, y, lasso)).length;
          if (inside / s.points.length > 0.5) sel.add(i);
        });
        setSelected(sel);
      }
      setLasso(null);
    } else if (current) {
      const next = [...strokes, current.points.length > 1 ? current : { ...current, points: [...current.points, [current.points[0][0] + 0.5, current.points[0][1] + 0.5, current.points[0][2]] as Pt] }];
      setStrokes(next);
      setCurrent(null);
      save(next);
    }
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if ((e.key === "Delete" || e.key === "Backspace") && selected.size) {
      e.preventDefault();
      const next = strokes.filter((_, i) => !selected.has(i));
      setStrokes(next);
      setSelected(new Set());
      save(next);
    }
    if (e.key === "Escape") setSelected(new Set());
  };

  const startResize = (e: React.PointerEvent) => {
    e.preventDefault();
    const y0 = e.clientY;
    const r = svg.current!.getBoundingClientRect();
    const k = SKETCH_W / r.width;
    const h0 = height;
    let h = h0;
    const mv = (ev: PointerEvent) => {
      h = Math.max(100, Math.min(1200, h0 + (ev.clientY - y0) * k));
      setHeight(h);
    };
    const end = () => {
      window.removeEventListener("pointermove", mv);
      window.removeEventListener("pointerup", end);
      updateAttributes({ height: Math.round(h) });
    };
    window.addEventListener("pointermove", mv);
    window.addEventListener("pointerup", end);
  };

  const tools: { id: Tool; label: string; icon: React.ReactNode }[] = [
    { id: "pen", label: "Pen", icon: <PenLine size={15} /> },
    { id: "marker", label: "Marker", icon: <Highlighter size={15} /> },
    { id: "eraser", label: "Eraser", icon: <Eraser size={15} /> },
    { id: "lasso", label: "Lasso: select, drag to move, Delete to remove", icon: <Lasso size={15} /> },
  ];

  return (
    <NodeViewWrapper className="note-sketch my-1" data-type="sketch">
      <figure className="note-block m-0" aria-label="Sketch">
        <div className="note-block-bar">
          <span className="lbl mr-auto">Sketch</span>
          {editable && (
            <>
              <span className="mr-1 flex items-center gap-1.5" role="radiogroup" aria-label="Color">
                {SKETCH_COLORS.map((c) => (
                  <button
                    key={c.c}
                    type="button"
                    role="radio"
                    aria-checked={color === c.c}
                    aria-label={c.label}
                    title={c.label}
                    onClick={() => {
                      setColor(c.c);
                      if (tool === "eraser" || tool === "lasso") setTool("pen");
                    }}
                    className={cn(
                      "border-border-strong h-4 w-4 cursor-pointer rounded-full border p-0 outline-offset-2",
                      color === c.c && "outline-accent outline-2 outline-solid",
                    )}
                    style={{ background: inkFill(c.c) }}
                  />
                ))}
              </span>
              {tools.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  className="tb"
                  aria-label={t.label}
                  title={t.label}
                  aria-pressed={tool === t.id}
                  onClick={() => {
                    setTool(t.id);
                    setSelected(new Set());
                  }}
                >
                  {t.icon}
                </button>
              ))}
              <button
                type="button"
                className="tb"
                title="Remove sketch"
                aria-label="Remove sketch"
                onClick={() => deleteNode()}
              >
                <Trash2 size={14} />
              </button>
            </>
          )}
        </div>
        <svg
          ref={svg}
          viewBox={`0 0 ${SKETCH_W} ${height}`}
          className={cn("sketch-canvas outline-none", editable && (tool === "eraser" ? "cursor-cell" : tool === "lasso" ? "cursor-default" : "cursor-crosshair"))}
          role="img"
          aria-label={`Sketch with ${strokes.length} strokes`}
          tabIndex={editable ? 0 : -1}
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={up}
          onKeyDown={onKeyDown}
        >
          {strokes.map((s, i) => (
            <path
              key={i}
              d={strokePath(s)}
              style={{ fill: inkFill(s.color), stroke: selected.has(i) ? "var(--color-accent)" : "none" }}
              opacity={s.tool === "marker" ? 0.45 : 1}
              strokeWidth={selected.has(i) ? 1.5 : 0}
            />
          ))}
          {current && <path d={strokePath(current, false)} style={{ fill: inkFill(current.color) }} opacity={current.tool === "marker" ? 0.45 : 1} />}
          {lasso && (
            <polyline points={lasso.map((p) => p.join(",")).join(" ")} style={{ fill: "color-mix(in oklab, var(--color-accent) 8%, transparent)", stroke: "var(--color-accent)" }} strokeDasharray="4 4" strokeWidth={1} />
          )}
        </svg>
        {editable && (
          <div
            className="hover:bg-chip border-line h-2 cursor-ns-resize border-t transition-colors duration-150"
            onPointerDown={startResize}
            role="separator"
            aria-label="Resize sketch"
          />
        )}
      </figure>
    </NodeViewWrapper>
  );
}
