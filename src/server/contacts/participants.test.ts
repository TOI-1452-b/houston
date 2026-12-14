import { describe, expect, it } from "vitest";
import { participantsOf, type ParticipantMail } from "./participants";

const mine = new Set(["me@x.com", "alias@x.com"]);
const base: ParticipantMail = { fromMe: false, folder: "inbox", fromAddress: "lena@acme.com", fromName: "Lena Weber", to: [{ address: "me@x.com" }], cc: [] };

describe("participantsOf", () => {
  it("received mail: only the sender", () => {
    const p = participantsOf({ ...base, cc: [{ address: "stranger@foo.com", name: "Stranger" }] }, mine);
    expect(p).toEqual([{ address: "lena@acme.com", name: "Lena Weber", direction: "received", kind: "person" }]);
  });

  it("sent mail: To and Cc recipients, not me, deduped and normalized", () => {
    const p = participantsOf(
      {
        ...base,
        fromMe: true,
        folder: "sent",
        fromAddress: "me@x.com",
        to: [{ address: "Lena@Acme.com", name: "Lena" }, { address: "alias@x.com" }],
        cc: [{ address: "lena@acme.com" }, { address: "tom@acme.com" }],
      },
      mine,
    );
    expect(p.map((x) => [x.address, x.direction])).toEqual([
      ["lena@acme.com", "sent"],
      ["tom@acme.com", "sent"],
    ]);
  });

  it("skips my own addresses as sender", () => {
    expect(participantsOf({ ...base, fromAddress: "alias@x.com" }, mine)).toEqual([]);
  });

  it("skips drafts, spam and trash", () => {
    for (const folder of ["drafts", "spam", "trash"] as const) expect(participantsOf({ ...base, folder }, mine)).toEqual([]);
  });

  it("keeps list and no-reply senders with their kind", () => {
    expect(participantsOf({ ...base, listId: "<news.acme.com>" }, mine)[0].kind).toBe("list");
    expect(participantsOf({ ...base, isNoreply: true }, mine)[0].kind).toBe("noreply");
  });

  it("ignores empty and malformed addresses", () => {
    expect(participantsOf({ ...base, fromAddress: "" }, mine)).toEqual([]);
    expect(participantsOf({ ...base, fromMe: true, to: [{ address: "undisclosed-recipients:" }] }, mine)).toEqual([]);
  });
});
