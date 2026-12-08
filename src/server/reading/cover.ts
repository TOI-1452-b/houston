// Book covers (VITA-102): page 1 rendered to webp, or a generated cover spec
// (ground color + one accent shape) chosen by Claude when a key is set, else derived from the title.
import type { CoverSpec } from "@/db/schema/reading";
import { pdfjs, type PdfDoc } from "./pdf";
import { getAnthropic, HAIKU, textOf } from "./anthropic";
import { autoCoverSpec, SHAPES } from "./cover-spec";

export const COVER_W = 240; // VITA-102: ~240 px wide
export const COVER_H = 360; // 2:3

const HEX = /^#[0-9A-Fa-f]{6}$/;

/** Claude picks a ground color and a shape. Falls back to the deterministic cover on any error. */
export async function chooseCoverSpec(title: string, author: string | null, variant = 0): Promise<CoverSpec> {
  const client = await getAnthropic();
  if (!client) return autoCoverSpec(title, author, variant);
  try {
    const res = await client.messages.create({
      model: HAIKU,
      max_tokens: 1024,
      output_config: {
        effort: "low",
        format: {
          type: "json_schema",
          schema: {
            type: "object",
            properties: {
              bg: { type: "string", description: "Ground color, hex #RRGGBB" },
              accent: { type: "string", description: "Accent color for the shape, hex #RRGGBB" },
              shape: { type: "string", enum: SHAPES },
            },
            required: ["bg", "accent", "shape"],
            additionalProperties: false,
          },
        },
      },
      messages: [
        {
          role: "user",
          content:
            `Design a minimal book cover for "${title}"${author ? ` by ${author}` : ""}. ` +
            "Pick one muted, dark ground color (lightness 15-35%, it sits in a dark dashboard, light text goes on it), " +
            "one accent color that contrasts with it, and one simple shape that fits the book's mood. No gradients." +
            (variant ? ` Variation ${variant}: choose something different from the obvious first choice.` : ""),
        },
      ],
    });
    const j = JSON.parse(textOf(res.content)) as { bg: string; accent: string; shape: CoverSpec["shape"] };
    if (!HEX.test(j.bg) || !HEX.test(j.accent) || !SHAPES.includes(j.shape)) throw new Error("bad cover spec");
    return { bg: j.bg, accent: j.accent, shape: j.shape, by: "claude" };
  } catch (e) {
    console.warn("[reading] Claude cover failed, using generated fallback:", e instanceof Error ? e.message : e);
    return autoCoverSpec(title, author, variant);
  }
}

/**
 * Renders page 1 as a 2:3 webp, and decides whether page 1 looks like a real cover:
 * a page with images and little text (or almost no text at all) counts as a cover;
 * a text page (paper, scan of a title page with lots of text) does not.
 */
export async function renderPage1(doc: PdfDoc): Promise<{ webp: Buffer; looksLikeCover: boolean }> {
  const { createCanvas } = await import("@napi-rs/canvas");
  const lib = await pdfjs();
  const page = await doc.getPage(1);
  const base = page.getViewport({ scale: 1 });
  // Fill a 2:3 box: scale so the page covers it, then center-crop.
  const scale = Math.max(COVER_W / base.width, COVER_H / base.height);
  const vp = page.getViewport({ scale });
  const full = createCanvas(Math.ceil(vp.width), Math.ceil(vp.height));
  const ctx = full.getContext("2d");
  ctx.fillStyle = "#FFFFFF";
  ctx.fillRect(0, 0, full.width, full.height);
  await page.render({ canvas: full as never, canvasContext: ctx as never, viewport: vp }).promise;
  const out = createCanvas(COVER_W, COVER_H);
  const ox = Math.max(0, (full.width - COVER_W) / 2);
  out.getContext("2d").drawImage(full, ox, 0, COVER_W, COVER_H, 0, 0, COVER_W, COVER_H);
  const webp = await out.encode("webp", 82);

  const tc = await page.getTextContent();
  const chars = (tc.items as { str?: string }[]).reduce((n, i) => n + (i.str?.trim().length ?? 0), 0);
  const ops = await page.getOperatorList();
  const imageOps = new Set<number>([lib.OPS.paintImageXObject, lib.OPS.paintInlineImageXObject, lib.OPS.paintImageXObjectRepeat]);
  const images = ops.fnArray.filter((f) => imageOps.has(f)).length;
  page.cleanup();
  const looksLikeCover = (images > 0 && chars < 600) || chars < 120;
  return { webp, looksLikeCover };
}
