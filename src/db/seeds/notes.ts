// Owned by milestone "10 · Notes". Idempotent: always ensures the Quick note; sample notes with --sample.
import { count, eq } from "drizzle-orm";
import { db } from "../index";
import { notes } from "../schema/notes";
import type { SeedFn } from "./index";
import { addChecklistItems, diagramBlock, heading, para, setChecklistItem, sketchBlock, table, taskList, txt, type PMNode, type SketchStroke } from "../../server/notes/doc";
import { normalizeDiagram } from "../../server/notes/diagram";
import { createNote, getQuickNote, updateNote } from "../../server/notes/service";

const doc = (...content: PMNode[]) => ({ type: "doc" as const, content });

function wave(x0: number, x1: number, y: number, amp: number, color: string, size = 3): SketchStroke {
  const points: [number, number, number][] = [];
  for (let x = x0; x <= x1; x += 6) points.push([x, y + Math.sin((x - x0) / 28) * amp, 0.5 + 0.2 * Math.sin(x / 40)]);
  return { tool: "pen", color, size, points };
}

function rect(x: number, y: number, w: number, h: number, color: string): SketchStroke {
  const pts: [number, number, number][] = [];
  const corners = [
    [x, y],
    [x + w, y],
    [x + w, y + h],
    [x, y + h],
    [x, y + 1],
  ];
  for (let i = 0; i < corners.length - 1; i++) {
    const [ax, ay] = corners[i];
    const [bx, by] = corners[i + 1];
    for (let t = 0; t <= 1; t += 0.1) pts.push([ax + (bx - ax) * t, ay + (by - ay) * t, 0.5]);
  }
  return { tool: "pen", color, size: 3, points: pts };
}

export const seedNotes: SeedFn = async ({ sample }) => {
  const quick = await getQuickNote();
  if (!sample) return;
  const [{ n }] = await db.select({ n: count() }).from(notes).where(eq(notes.isQuick, false));
  if (n > 0) return;

  if (!quick.doc?.content?.some((c) => (c as PMNode).type === "taskList")) {
    let d = addChecklistItems(quick.doc, ["Call notary about the signed draft", "Buy printer paper", "Book train to Hamburg"]);
    d = setChecklistItem(d, 1, { checked: true });
    await updateNote(quick.id, { doc: d }, "system");
  }

  const flow = normalizeDiagram("New request | SharePoint -> Approval | Power Automate -> Data room access | advisors; Approval -.-> Escalate after 48 h");
  flow.nodes[2].data.tone = "ok";
  flow.nodes[3].data.tone = "accent";
  await createNote(
    {
      title: "Project Atlas – DD plan",
      folder: "Projects",
      tags: ["atlas"],
      pinned: true,
      doc: doc(
        {
          type: "paragraph",
          content: [
            txt("Advisors need data room access by Friday. Tax folder stays hidden until the NDA addendum is signed. "),
            txt("Ask Lena about the second advisor.", [{ type: "highlight", attrs: { color: "yellow" } }]),
          ],
        },
        heading(2, "To do"),
        taskList([
          { text: "Confirm folders 1–4 for both advisors", checked: true },
          { text: "Send NDA addendum to Lena" },
          { text: "Check tax folder permissions" },
          { text: "Update index v3" },
        ]),
        table(
          ["Folder", "Advisor A", "Advisor B"],
          [
            ["1 · Corporate", "read", "read"],
            ["2 · Financials", "read", "read"],
            ["3 · Contracts", "read", "—"],
            ["9 · Tax", "hidden", "hidden"],
          ],
        ),
        diagramBlock(flow, 260),
        sketchBlock([wave(40, 340, 80, 26, "#EDEBE6"), rect(400, 40, 110, 70, "#7FA6D9"), wave(540, 640, 75, 12, "#F08A6E")], 160),
        para("Status #atlas"),
      ),
    },
    "system",
  );
  await createNote(
    {
      title: "Fund thesis – structure",
      folder: "Projects",
      tags: ["ideas"],
      doc: doc(
        para("Problem, why now, thesis, portfolio construction."),
        { type: "bulletList", content: ["Problem", "Why now", "Thesis", "Portfolio construction"].map((t) => ({ type: "listItem", content: [para(t)] })) },
        diagramBlock(normalizeDiagram("Thesis -> Sourcing -> {Fit?} -|yes|-> Invest; Fit? -.|no|.-> Pass")),
      ),
    },
    "system",
  );
  await createNote(
    {
      title: "Kitchen measurements",
      folder: "Home",
      doc: doc(
        para("Wall A 3.40 m, window 1.20 m from the left."),
        table(["Wall", "Length", "Notes"], [["A", "3.40 m", "window"], ["B", "2.65 m", "door"]]),
        sketchBlock([rect(60, 30, 300, 110, "#EDEBE6"), rect(120, 30, 80, 14, "#7FA6D9")], 170),
      ),
    },
    "system",
  );
  await createNote(
    {
      title: "Gift ideas",
      tags: ["ideas"],
      doc: doc(taskList([{ text: "Mum: garden book" }, { text: "Jonas: espresso cups" }, { text: "Lena: concert tickets" }])),
    },
    "system",
  );
};
