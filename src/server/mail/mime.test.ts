import { describe, expect, it } from "vitest";
import { appendSignature, buildMime, newMessageId, replySubject } from "./mime";
import { parseRaw } from "./parse";

describe("MIME build + parse round trip", () => {
  it("keeps threading headers, list headers and attachments", async () => {
    const raw = await buildMime({
      from: { address: "me@x.com", name: "Me" },
      to: [{ address: "lena@deal.com", name: "Lena" }],
      cc: [{ address: "team@deal.com" }],
      bcc: [{ address: "secret@x.com" }],
      subject: replySubject("Data room"),
      text: "Sure.\n\nOn Mon, Lena <lena@deal.com> wrote:\n> Which folders?",
      messageId: newMessageId("me@x.com"),
      inReplyTo: "<a1@deal.com>",
      references: ["<a0@deal.com>", "<a1@deal.com>"],
      headers: { "List-Id": "<news.example.com>" },
      attachments: [{ filename: "index.xlsx", contentType: "application/vnd.ms-excel", content: Buffer.from("abc") }],
    });
    expect(raw.toString()).not.toContain("secret@x.com"); // SMTP: Bcc never in the message
    const n = await parseRaw(raw);
    expect(n.subject).toBe("Re: Data room");
    expect(n.inReplyTo).toBe("<a1@deal.com>");
    expect(n.references).toEqual(["<a0@deal.com>", "<a1@deal.com>"]);
    expect(n.to[0]).toEqual({ address: "lena@deal.com", name: "Lena" });
    expect(n.cc[0].address).toBe("team@deal.com");
    expect(n.listId).toBe("<news.example.com>");
    expect(n.attachments[0].filename).toBe("index.xlsx");
    expect(n.quotedFrom).not.toBeNull();
    expect(n.snippet).toBe("Sure.");
  });
  it("keeps Bcc for Gmail / Graph uploads", async () => {
    const raw = await buildMime({ from: { address: "me@x.com" }, to: [{ address: "a@b.com" }], bcc: [{ address: "s@x.com" }], subject: "s", text: "t", messageId: "<1@x.com>" }, { keepBcc: true });
    expect(raw.toString()).toContain("s@x.com");
  });
  it("adds the signature once", () => {
    const a = appendSignature("Hi", null, "Lenny");
    expect(a.text).toBe("Hi\n\n-- \nLenny");
    expect(appendSignature(a.text, null, "Lenny").text).toBe(a.text);
  });
});
