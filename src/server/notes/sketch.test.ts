import { describe, expect, it } from "vitest";
import { sketchSvg, strokePath, SKETCH_W } from "./sketch";
import type { SketchStroke } from "./doc";

const line: SketchStroke = {
  tool: "pen",
  color: "#F08A6E",
  size: 3.5,
  points: [
    [10, 10, 0.5],
    [60, 40, 0.5],
    [120, 20, 0.5],
  ],
};

describe("sketch rendering", () => {
  it("turns a stroke into a closed outline path", () => {
    const d = strokePath(line);
    expect(d.startsWith("M")).toBe(true);
    expect(d.endsWith("Z")).toBe(true);
  });

  it("renders a standalone SVG with one path per stroke and marker opacity", () => {
    const svg = sketchSvg([line, { ...line, tool: "marker", size: 16, color: "#E0B567" }], 200);
    expect(svg).toContain(`viewBox="0 0 ${SKETCH_W} 200"`);
    expect(svg.match(/<path /g)).toHaveLength(2);
    expect(svg).toContain('opacity="0.45"');
    expect(svg).toContain('fill="#161615"');
  });

  it("escapes colors and skips empty strokes", () => {
    const svg = sketchSvg([{ ...line, color: '"><script>' }, { ...line, points: [] }], 100, { background: null });
    expect(svg).not.toContain("<script>");
    expect(svg.match(/<path /g)).toHaveLength(1);
    expect(svg).not.toContain("<rect");
  });
});
