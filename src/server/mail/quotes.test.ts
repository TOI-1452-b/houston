import { describe, expect, it } from "vitest";
import { detectQuotes, makeSnippet, newText, summaryFinished } from "./quotes";

describe("quote and signature detection", () => {
  it("cuts Gmail-style quotes", () => {
    const t = "Looks good, see you Thursday.\n\nOn Mon, 7 Dec 2026 at 10:02, Jonas <j@x.com> wrote:\n> Here is the draft";
    expect(newText(t, detectQuotes(t))).toBe("Looks good, see you Thursday.");
  });
  it("cuts German Outlook headers", () => {
    const t = "Passt!\n\nVon: Lena Weber\nGesendet: Montag, 7. Dezember 2026 09:12\nAn: Me\nBetreff: Atlas";
    expect(newText(t, detectQuotes(t))).toBe("Passt!");
  });
  it("hides '-- ' signatures and 'Sent from my'", () => {
    const a = "Perfect, see you then.\n-- \nJonas Keller\nTT Combinator";
    expect(newText(a, detectQuotes(a))).toBe("Perfect, see you then.");
    const b = "Ok!\n\nSent from my iPhone";
    expect(newText(b, detectQuotes(b))).toBe("Ok!");
  });
  it("keeps plain mail untouched", () => {
    const t = "Just one line.";
    expect(detectQuotes(t)).toEqual({ quotedFrom: null, signatureFrom: null });
  });
  it("snippets collapse whitespace and cut", () => {
    expect(makeSnippet("a\n\n b   c", 10)).toBe("a b c");
    expect(makeSnippet("x".repeat(300)).length).toBeLessThanOrEqual(161);
  });
});

describe("summary cut off (MAIL-26)", () => {
  it("a summary that ends mid-sentence is not finished", () => {
    expect(summaryFinished("Lena asks for the term sheet by Friday.")).toBe(true);
    expect(summaryFinished("Open: the data room (index v2).  ")).toBe(true);
    expect(summaryFinished("…remaining Taylor Wessing items (")).toBe(false);
    expect(summaryFinished("You still owe the remaining Taylor Wessing items")).toBe(false);
  });
});
