import { describe, expect, it } from "vitest";
import type { RuleCondition } from "@/db/schema/mail";
import { assignBoxes, DEFAULT_SMART_BOXES, describeCondition, evalRules, isPersonal, MY_ADDRESSES, PREVIOUS_DEFAULT_RULES, upgradedDefaultRules, type RuleContext, type RuleMessage } from "./rules";

const ctx: RuleContext = {
  myAddresses: new Set(["me@x.com", "work@company.com"]),
  vipAddresses: new Set(["lena@deal.com"]),
  accountNames: new Map([[1, ["Outlook · work", "work@company.com"]]]),
  now: new Date("2026-12-08T12:00:00Z"),
};

function msg(p: Partial<RuleMessage> = {}): RuleMessage {
  return {
    accountId: 1,
    fromAddress: "jonas@tt.com",
    to: [{ address: "me@x.com" }],
    cc: [],
    subject: "Hello",
    text: "Body text",
    headers: {},
    hasAttachments: false,
    date: new Date("2026-12-08T10:00:00Z"),
    fromMe: false,
    toMe: true,
    isNoreply: false,
    listId: null,
    listUnsubscribe: null,
    iWroteLast: false,
    ...p,
  };
}

const focus = DEFAULT_SMART_BOXES.find((b) => b.key === "focus")!.rules;

describe("smart box rules", () => {
  it("Focus matches direct personal mail", () => {
    expect(evalRules(focus, msg(), ctx)).toBe(true);
  });
  it("Focus skips newsletters and no-reply senders", () => {
    expect(evalRules(focus, msg({ listUnsubscribe: "<mailto:u@x>" }), ctx)).toBe(false);
    expect(evalRules(focus, msg({ fromAddress: "no-reply@shop.com" }), ctx)).toBe(false);
  });
  it("Focus: OR VIP lets a VIP through even via CC", () => {
    expect(evalRules(focus, msg({ fromAddress: "lena@deal.com", to: [{ address: "x@y.com" }], cc: [{ address: "me@x.com" }] }), ctx)).toBe(true);
  });
  it("AND binds tighter than OR", () => {
    const rules: RuleCondition[] = [
      { op: "IF", field: "subject", cmp: "contains", value: "a" },
      { op: "AND", field: "subject", cmp: "contains", value: "b" },
      { op: "OR", field: "subject", cmp: "contains", value: "c" },
    ];
    expect(evalRules(rules, msg({ subject: "c only" }), ctx)).toBe(true);
    expect(evalRules(rules, msg({ subject: "a only" }), ctx)).toBe(false);
    expect(evalRules(rules, msg({ subject: "a and b" }), ctx)).toBe(true);
  });
  it("wildcards, domains, headers, age and account", () => {
    expect(evalRules([{ op: "IF", field: "subject", cmp: "matches", value: "*invoice*, *rechnung*" }], msg({ subject: "Ihre Rechnung 12" }), ctx)).toBe(true);
    expect(evalRules([{ op: "IF", field: "domain", cmp: "matches", value: "*.tt.com, tt.com" }], msg(), ctx)).toBe(true);
    expect(evalRules([{ op: "IF", field: "header", cmp: "matches", value: "X-Mailer: *Mailchimp*" }], msg({ headers: { "x-mailer": "Mailchimp 1.2" } }), ctx)).toBe(true);
    expect(evalRules([{ op: "IF", field: "header", cmp: "is_missing", value: "List-Id" }], msg(), ctx)).toBe(true);
    expect(evalRules([{ op: "IF", field: "age_days", cmp: "older_than", value: "2" }], msg({ date: new Date("2026-12-01") }), ctx)).toBe(true);
    expect(evalRules([{ op: "IF", field: "account", cmp: "is", value: "work@company.com" }], msg(), ctx)).toBe(true);
    expect(evalRules([{ op: "IF", field: "recipient", cmp: "contains", value: MY_ADDRESSES }], msg({ to: [{ address: "other@y.com" }] }), ctx)).toBe(false);
  });
  it("first match is exclusive, also-show boxes add on", () => {
    const boxes = [
      { id: 1, name: "A", enabled: true, alsoShow: false, rules: [{ op: "IF", field: "subject", cmp: "contains", value: "x" } as RuleCondition] },
      { id: 2, name: "B", enabled: true, alsoShow: false, rules: [{ op: "IF", field: "subject", cmp: "contains", value: "x" } as RuleCondition] },
      { id: 3, name: "C", enabled: true, alsoShow: true, rules: [{ op: "IF", field: "subject", cmp: "contains", value: "x" } as RuleCondition] },
    ];
    expect(assignBoxes(boxes, msg({ subject: "x" }), ctx).map((b) => b.boxId)).toEqual([1, 3]);
  });
});

describe("personal filter", () => {
  const all = { toMe: true, notOnlyCc: true, noLists: true, noNoreply: true, vipAlways: true };
  const base = { toMe: true, ccMe: false, fromMe: false, listId: null, listUnsubscribe: null, isNoreply: false, vip: false };
  it("hides CC-only, lists and no-reply; VIPs always shown", () => {
    expect(isPersonal(base, all)).toBe(true);
    expect(isPersonal({ ...base, toMe: false, ccMe: true }, all)).toBe(false);
    expect(isPersonal({ ...base, listId: "<l.x>" }, all)).toBe(false);
    expect(isPersonal({ ...base, isNoreply: true }, all)).toBe(false);
    expect(isPersonal({ ...base, toMe: false, ccMe: true, vip: true }, all)).toBe(true);
  });
  it("each part can be switched off", () => {
    expect(isPersonal({ ...base, toMe: false, ccMe: true }, { ...all, notOnlyCc: false })).toBe(true);
    expect(isPersonal({ ...base, listId: "<l.x>" }, { ...all, noLists: false })).toBe(true);
  });
});

describe("default boxes, second round (MAIL-28, MAIL-30, MAIL-22)", () => {
  const receipts = DEFAULT_SMART_BOXES.find((b) => b.key === "receipts")!.rules;
  it("Focus leaves out mail I sent, also to my own other address", () => {
    expect(evalRules(focus, msg({ fromAddress: "me@x.com", fromMe: true, to: [{ address: "work@company.com" }] }), ctx)).toBe(false);
  });
  it("Receipts: shop marketing without a receipt word stays out", () => {
    expect(evalRules(receipts, msg({ fromAddress: "news@uber.com", subject: "Ihr nächster großer Moment wartet" }), ctx)).toBe(false);
  });
  it("Receipts: a receipt word from a person (a reply) stays out", () => {
    expect(evalRules(receipts, msg({ fromAddress: "mum@family.de", subject: "AW: Abrechnungen Forderungskauf" }), ctx)).toBe(false);
  });
  it("Receipts: shop + receipt word, or no-reply / billing sender + receipt word", () => {
    expect(evalRules(receipts, msg({ fromAddress: "auto@amazon.de", subject: "Ihre Bestellung bei Amazon.de" }), ctx)).toBe(true);
    expect(evalRules(receipts, msg({ fromAddress: "billing@hoster.io", subject: "Invoice 2026-12" }), ctx)).toBe(true);
    expect(evalRules(receipts, msg({ fromAddress: "no-reply@shop.example", subject: "Your receipt" }), ctx)).toBe(true);
  });
  it("yes/no conditions read as one phrase", () => {
    expect(describeCondition({ op: "IF", field: "vip", cmp: "is_true" })).toBe("Sender is VIP");
    expect(describeCondition({ op: "IF", field: "has_attachment", cmp: "is_false" })).toBe("No attachment");
  });
  it("only untouched default boxes move to the new rules", () => {
    expect(upgradedDefaultRules("receipts", PREVIOUS_DEFAULT_RULES.receipts[0])).toEqual(receipts);
    expect(upgradedDefaultRules("focus", PREVIOUS_DEFAULT_RULES.focus[0])).toEqual(focus);
    const edited = [...PREVIOUS_DEFAULT_RULES.receipts[0], { op: "OR" as const, field: "sender" as const, cmp: "is" as const, value: "x@y.z" }];
    expect(upgradedDefaultRules("receipts", edited)).toBeNull();
    expect(upgradedDefaultRules("receipts", receipts)).toBeNull();
    expect(upgradedDefaultRules(null, receipts)).toBeNull();
  });
});
