import { describe, expect, it } from "vitest";
import {
  addChecklistItems,
  blockTypes,
  checklistItems,
  emptyDoc,
  findChecklistItem,
  hashtags,
  heading,
  insertBlocks,
  para,
  plainText,
  removeChecklistItem,
  setChecklistItem,
  setTable,
  sketchBlock,
  table,
  taskList,
  upsertDiagram,
  type PMNode,
} from "./doc";
import { layoutDiagram, normalizeDiagram, parseDiagramText } from "./diagram";
import { docToMarkdown, markdownToBlocks, markdownToDoc, splitTitle } from "./markdown";
import type { NoteDoc } from "@/db/schema/notes";

const doc = (...content: PMNode[]): NoteDoc => ({ type: "doc", content });

describe("doc helpers", () => {
  it("extracts plain text incl. checklist items, table cells and diagram labels", () => {
    const d = doc(
      para("Intro"),
      taskList([{ text: "Call notary" }, { text: "Send NDA", checked: true }]),
      table(["Folder", "Advisor"], [["Tax", "hidden"]]),
      { type: "diagram", attrs: { nodes: [{ id: "a", type: "box", position: { x: 0, y: 0 }, data: { label: "Approval" } }], edges: [] } },
    );
    const t = plainText(d);
    expect(t).toContain("Call notary");
    expect(t).toContain("Tax | hidden");
    expect(t).toContain("Approval");
    expect(blockTypes(d)).toEqual(["checklist", "table", "diagram"]);
  });

  it("finds hashtags", () => {
    expect(hashtags("Plan #atlas and #Ideas, not a#b or # x")).toEqual(["atlas", "ideas"]);
  });

  it("adds, toggles and removes checklist items", () => {
    let d = addChecklistItems(emptyDoc(), ["One", "Two"]);
    expect(d.content).toHaveLength(1);
    d = addChecklistItems(d, ["Three"]);
    expect(checklistItems(d).map((i) => i.text)).toEqual(["One", "Two", "Three"]);
    const item = findChecklistItem(d, { text: "two" })!;
    d = setChecklistItem(d, item.index, { checked: true });
    expect(checklistItems(d)[1].checked).toBe(true);
    d = setChecklistItem(d, 0, { text: "Uno" });
    expect(checklistItems(d)[0].text).toBe("Uno");
    d = removeChecklistItem(d, 1);
    expect(checklistItems(d).map((i) => i.text)).toEqual(["Uno", "Three"]);
  });

  it("inserts under a heading and replaces tables", () => {
    let d = doc(heading(2, "To do"), para("a"), heading(2, "Later"), para("b"));
    const r = insertBlocks(d, [para("new")], "to do");
    expect(r.found).toBe(true);
    expect(plainText(r.doc).split("\n")).toEqual(["To do", "a", "new", "Later", "b"]);
    d = setTable(d, { header: ["A"], rows: [["1"]] }).doc;
    d = setTable(d, { header: ["B"], rows: [["2"]], index: 0 }).doc;
    expect(plainText(d)).toContain("B\n2");
    expect(plainText(d)).not.toContain("A\n1");
  });

  it("upserts diagrams", () => {
    const g = normalizeDiagram("A -> B");
    let r = upsertDiagram(null, g);
    expect(r.replaced).toBe(false);
    r = upsertDiagram(r.doc, normalizeDiagram("A -> C"), { index: 0 });
    expect(r.replaced).toBe(true);
    expect(blockTypes(r.doc)).toEqual(["diagram"]);
  });
});

describe("diagram text form", () => {
  it("parses chains, dashed edges, labels and shapes", () => {
    const d = parseDiagramText("Request -> Approval -> Data room; Approval -.-> Escalate (48 h)\n{Approved?} -|no|-> Request");
    expect(d.nodes.map((n) => n.data.label)).toEqual(["Request", "Approval", "Data room", "Escalate (48 h)", "Approved?"]);
    expect(d.nodes[4].type).toBe("decision");
    expect(d.edges).toHaveLength(4);
    expect(d.edges[2]).toMatchObject({ dashed: true });
    expect(d.edges[3]).toMatchObject({ label: "no" });
  });

  it("lays out left to right without overlaps", () => {
    const d = layoutDiagram(parseDiagramText("A -> B -> C; B -> D"));
    const [a, b, c] = d.nodes;
    expect(a.position.x).toBeLessThan(b.position.x);
    expect(b.position.x).toBeLessThan(c.position.x);
    const boxes = d.nodes.map((n) => ({ x: n.position.x, y: n.position.y, w: n.width!, h: n.height! }));
    for (let i = 0; i < boxes.length; i++)
      for (let j = i + 1; j < boxes.length; j++) {
        const p = boxes[i];
        const q = boxes[j];
        const overlap = p.x < q.x + q.w && q.x < p.x + p.w && p.y < q.y + q.h && q.y < p.y + p.h;
        expect(overlap).toBe(false);
      }
  });
});

describe("markdown", () => {
  it("round-trips checklist, table, marks and diagrams", () => {
    const src = [
      "## To do",
      "",
      "- [ ] Call **notary**",
      "- [x] Send ~~old~~ NDA",
      "",
      "| Folder | Who |",
      "| --- | --- |",
      "| Tax | hidden |",
      "",
      "Some _text_ with ==highlight== and <u>under</u> and [@Fix routing](/projects/1).",
      "",
      "```diagram",
      "Request -> Approval",
      "```",
    ].join("\n");
    const d = markdownToDoc(src);
    expect(blockTypes(d)).toEqual(["checklist", "table", "diagram", "link"]);
    expect(checklistItems(d)).toEqual([
      { index: 0, text: "Call notary", checked: false },
      { index: 1, text: "Send old NDA", checked: true },
    ]);
    const out = docToMarkdown(d);
    expect(out).toContain("- [ ] Call **notary**");
    expect(out).toContain("- [x] Send ~~old~~ NDA");
    expect(out).toContain("| Tax | hidden |");
    expect(out).toContain("==highlight==");
    expect(out).toContain("<u>under</u>");
    expect(out).toContain("[@Fix routing](/projects/1)");
    // Diagram survives as JSON and parses back to the same nodes.
    const again = markdownToDoc(out);
    expect(plainText(again)).toBe(plainText(d));
  });

  it("keeps sketches via markers and splits a title", () => {
    const prev = doc(para("x"), sketchBlock([{ tool: "pen", color: "#fff", size: 3, points: [[1, 2, 0.5]] }]));
    const md = docToMarkdown(prev);
    expect(md).toContain("<!-- sketch:0 -->");
    expect(blockTypes(markdownToDoc(md, prev))).toEqual(["sketch"]);
    expect(splitTitle("# Hello\n\nbody")).toEqual({ title: "Hello", body: "body" });
    expect(markdownToBlocks("- [ ] a\n- [ ] b")[0].type).toBe("taskList");
  });
});
