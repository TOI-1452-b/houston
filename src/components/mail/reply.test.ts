import { describe, expect, it } from "vitest";
import { replyRecipients, replySubject, type ReplySource } from "./reply";
import { parseInbox, toSearch } from "./inbox-params";

const m: ReplySource = {
  id: 1,
  accountId: 1,
  fromAddress: "lena@deal.com",
  fromName: "Lena",
  fromMe: false,
  to: [{ address: "me@x.com" }, { address: "max@deal.com" }],
  cc: [{ address: "team@deal.com" }, { address: "ME@x.com" }],
  replyTo: [],
  subject: "Atlas",
  text: "",
  date: new Date(),
};
const mine = new Set(["me@x.com"]);

describe("reply recipients", () => {
  it("reply goes to the sender only", () => {
    expect(replyRecipients(m, mine, false)).toEqual({ to: [{ address: "lena@deal.com", name: "Lena" }], cc: [] });
  });
  it("reply all drops my own addresses", () => {
    const r = replyRecipients(m, mine, true);
    expect(r.to.map((a) => a.address)).toEqual(["lena@deal.com", "max@deal.com"]);
    expect(r.cc.map((a) => a.address)).toEqual(["team@deal.com"]);
  });
  it("my own last mail: reply to its recipients", () => {
    expect(replyRecipients({ ...m, fromMe: true, fromAddress: "me@x.com" }, mine, false).to.map((a) => a.address)).toEqual(["max@deal.com"]);
  });
  it("Re: only once", () => {
    expect(replySubject("AW: x")).toBe("AW: x");
    expect(replySubject("x")).toBe("Re: x");
  });
});

describe("inbox URL state", () => {
  it("round-trips", () => {
    const s = parseInbox(new URLSearchParams("box=receipts&unread=1&att=1&sort=importance&thread=5"));
    expect(s).toMatchObject({ box: "receipts", unread: true, attachments: true, sort: "importance", thread: 5, toMe: false });
    expect(parseInbox(new URLSearchParams(toSearch(s)))).toEqual(s);
  });
  it("ignores unknown sort and folder", () => {
    const s = parseInbox({ sort: "bogus", folder: "nope" });
    expect(s.sort).toBeNull();
    expect(s.folder).toBeNull();
  });
});
