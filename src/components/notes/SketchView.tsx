"use client";
// Sketch block: vector strokes (perfect-freehand), rendered as SVG. Mouse, touch and pen (pressure).
import { useEffect, useRef, useState } from "react";
import { NodeViewWrapper, type NodeViewProps } from "@tiptap/react";
import { getStroke } from "perfect-freehand";
import { Eraser, Highlighter, Lasso, PenLine, Trash2 } from "lucide-react";
import type { SketchStroke } from "@/server/notes/doc";
import { cn } from "@/lib/cn";

export const SKETCH_W = 720;
export const SKETCH_COLORS = [
  { c: "#EDEBE6", label: "White" },
  { c: "#F08A6E", label: "Coral" },
  { c: "#7FA6D9", label: "Blue" },
  { c: "#8DB8A9", label: "Green" },
  { c: "#E0B567", label: "Yellow" },
];

type Tool = "pen" | "marker" | "eraser" | "lasso";
type Pt = [number, number, number];

function pathFromStroke(pts: number[][]): string {
  if (pts.length < 2) return "";
  let d = `M${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)} Q`;
  for (let i = 0; i < pts.length; i++) {
    const [x0, y0] = pts[i];
    const [x1, y1] = pts[(i + 1) % pts.length];
    d += `${x0.toFixed(1)},${y0.toFixed(1)} ${((x0 + x1) / 2).toFixed(1)},${((y0 + y1) / 2).toFixed(1)} `;
  }
  return d + "Z";
}

export function strokePath(s: SketchStroke, complete = true) {
  const simulate = s.points.every((p) => p[2] === 0.5);
  const marker = s.tool === "marker";
  return pathFromStroke(
    getStroke(s.points, {
      size: s.size,
      thinning: marker ? 0 : 0.55,
      smoothing: 0.6,
      streamline: 0.45,
      simulatePressure: simulate && !marker,
      last: complete,
    }),
  );
}

/** Read-only SVG of strokes (also used by exports/previews). */
export function SketchSvg({ strokes, height, className }: { strokes: SketchStroke[]; height: number; className?: string }) {
  return (
    <svg viewBox={`0 0 ${SKETCH_W} ${height}`} className={className} role="img" aria-label="Sketch">
      {strokes.map((s, i) => (
        <path key={i} d={strokePath(s)} fill={s.color} opacity={s.tool === "marker" ? 0.45 : 1} />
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
                      "h-4 w-4 cursor-pointer rounded-full border-0 p-0 outline-offset-2",
                      color === c.c && "outline-text outline-2 outline-solid",
                    )}
                    style={{ background: c.c }}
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
              fill={s.color}
              opacity={s.tool === "marker" ? 0.45 : 1}
              stroke={selected.has(i) ? "#7FA6D9" : "none"}
              strokeWidth={selected.has(i) ? 1.5 : 0}
            />
          ))}
          {current && <path d={strokePath(current, false)} fill={current.color} opacity={current.tool === "marker" ? 0.45 : 1} />}
          {lasso && (
            <polyline points={lasso.map((p) => p.join(",")).join(" ")} fill="rgba(127,166,217,.08)" stroke="#7FA6D9" strokeDasharray="4 4" strokeWidth={1} />
          )}
        </svg>
        {editable && (
          <div
            className="hover:bg-chip h-2 cursor-ns-resize border-t border-[#262624]"
            onPointerDown={startResize}
            role="separator"
            aria-label="Resize sketch"
          />
        )}
      </figure>
    </NodeViewWrapper>
  );
}
