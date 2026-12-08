// Sketch rendering: vector strokes (perfect-freehand) to SVG paths. Pure; used by the editor's
// sketch block and by MCP (sketches are read-only there and returned as an SVG image).
import { getStroke } from "perfect-freehand";
import type { SketchStroke } from "./doc";

/** Sketch coordinate width; strokes are stored in this space and scaled to fit. */
export const SKETCH_W = 720;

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

/** Outline path of one stroke (filled, perfect-freehand smoothing; pressure from Apple Pencil when present). */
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

const esc = (s: string) => s.replace(/[<>&"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" })[c]!);

/** Standalone SVG document of a sketch (dark background like the dashboard). */
export function sketchSvg(strokes: SketchStroke[], height: number, opts: { background?: string | null } = {}): string {
  const bg = opts.background === undefined ? "#161615" : opts.background;
  const paths = strokes
    .map((s) => {
      const d = strokePath(s);
      if (!d) return "";
      const opacity = s.tool === "marker" ? ' opacity="0.45"' : "";
      return `<path d="${d}" fill="${esc(s.color)}"${opacity}/>`;
    })
    .join("");
  const rect = bg ? `<rect width="100%" height="100%" fill="${esc(bg)}"/>` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${SKETCH_W} ${Math.round(height)}" width="${SKETCH_W}" height="${Math.round(height)}">${rect}${paths}</svg>`;
}
