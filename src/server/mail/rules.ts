// Smart box rules (VITA-130). Pure functions: no DB, unit tested.
import type { MailAddress, RuleCondition } from "@/db/schema/mail";
import { domainOf, normalizeAddress, wildcardMatch } from "./addresses";

export type RuleMessage = {
  accountId: number;
  fromAddress: string;
  to: MailAddress[];
  cc: MailAddress[];
  subject: string;
  text: string;
  headers: Record<string, string>;
  hasAttachments: boolean;
  date: Date;
  fromMe: boolean;
  toMe: boolean;
  isNoreply: boolean;
  listId: string | null;
  listUnsubscribe: string | null;
  /** Thread facts. */
  iWroteLast: boolean;
};

export type RuleContext = {
  myAddresses: Set<string>;
  vipAddresses: Set<string>;
  accountNames: Map<number, string[]>; // id → [label, address]
  now: Date;
};

export const MY_ADDRESSES = "my addresses";
export const VIP_LIST = "VIP list";

export const FIELD_LABELS: Record<RuleCondition["field"], string> = {
  recipient: "Recipient (To)",
  recipient_any: "Recipient (To or Cc)",
  sender: "Sender",
  domain: "Sender domain",
  subject: "Subject",
  body: "Body",
  header: "Header",
  has_attachment: "Has attachment",
  account: "Account",
  age_days: "Age (days)",
  i_wrote_last: "I wrote last",
  vip: "Sender is VIP",
};

export const CMP_LABELS: Record<RuleCondition["cmp"], string> = {
  contains: "contains",
  not_contains: "does not contain",
  is: "is",
  is_not: "is not",
  matches: "matches",
  not_matches: "does not match",
  is_missing: "is missing",
  is_present: "is present",
  older_than: "older than",
  newer_than: "newer than",
  is_true: "is true",
  is_false: "is false",
};

/** Which comparisons make sense per field (rule builder). */
export const FIELD_CMPS: Record<RuleCondition["field"], RuleCondition["cmp"][]> = {
  recipient: ["contains", "not_contains", "is", "matches", "not_matches"],
  recipient_any: ["contains", "not_contains", "is", "matches", "not_matches"],
  sender: ["contains", "not_contains", "is", "is_not", "matches", "not_matches"],
  domain: ["is", "is_not", "matches", "not_matches"],
  subject: ["contains", "not_contains", "matches", "not_matches"],
  body: ["contains", "not_contains", "matches"],
  header: ["is_missing", "is_present", "contains", "matches"],
  has_attachment: ["is_true", "is_false"],
  account: ["is", "is_not"],
  age_days: ["older_than", "newer_than"],
  i_wrote_last: ["is_true", "is_false"],
  vip: ["is_true", "is_false"],
};

function textMatch(values: string[], cmp: RuleCondition["cmp"], raw: string, ctx: RuleContext): boolean {
  const value = raw.trim();
  const lower = value.toLowerCase();
  const special = lower === MY_ADDRESSES ? ctx.myAddresses : lower === VIP_LIST.toLowerCase() ? ctx.vipAddresses : null;
  const vs = values.map((v) => v.toLowerCase());
  const anyOf = (fn: (v: string) => boolean) => vs.some(fn);
  switch (cmp) {
    case "contains":
      return special ? anyOf((v) => special.has(normalizeAddress(v))) : anyOf((v) => lower.split(",").some((p) => p.trim() && v.includes(p.trim())));
    case "not_contains":
      return !textMatch(values, "contains", raw, ctx);
    case "is":
      return special ? anyOf((v) => special.has(normalizeAddress(v))) : anyOf((v) => lower.split(",").some((p) => v === p.trim()));
    case "is_not":
      return !textMatch(values, "is", raw, ctx);
    case "matches":
      return special ? anyOf((v) => special.has(normalizeAddress(v))) : anyOf((v) => wildcardMatch(v, value));
    case "not_matches":
      return !textMatch(values, "matches", raw, ctx);
    default:
      return false;
  }
}

export function evalCondition(c: RuleCondition, m: RuleMessage, ctx: RuleContext): boolean {
  const v = c.value ?? "";
  switch (c.field) {
    case "recipient":
      return textMatch(m.to.map((a) => a.address), c.cmp, v, ctx);
    case "recipient_any":
      return textMatch([...m.to, ...m.cc].map((a) => a.address), c.cmp, v, ctx);
    case "sender":
      return textMatch([m.fromAddress], c.cmp, v, ctx);
    case "domain":
      return textMatch([domainOf(m.fromAddress)], c.cmp, v, ctx);
    case "subject":
      return textMatch([m.subject], c.cmp, v, ctx);
    case "body":
      return textMatch([m.text.slice(0, 20000)], c.cmp, v, ctx);
    case "header": {
      // value: "List-Unsubscribe" or "X-Mailer: *Mailchimp*"
      const i = v.indexOf(":");
      const name = (i < 0 ? v : v.slice(0, i)).trim().toLowerCase();
      const pattern = i < 0 ? "" : v.slice(i + 1).trim();
      const hv = m.headers[name] ?? (name === "list-id" ? m.listId : name === "list-unsubscribe" ? m.listUnsubscribe : undefined);
      if (c.cmp === "is_missing") return !hv;
      if (c.cmp === "is_present") return !!hv;
      if (!hv) return false;
      return textMatch([hv], c.cmp, pattern || "*", ctx);
    }
    case "has_attachment":
      return c.cmp === "is_false" ? !m.hasAttachments : m.hasAttachments;
    case "account": {
      const names = (ctx.accountNames.get(m.accountId) ?? []).concat(String(m.accountId));
      return textMatch(names, c.cmp === "is_not" ? "is_not" : "contains", v, ctx);
    }
    case "age_days": {
      const days = (ctx.now.getTime() - m.date.getTime()) / 86_400_000;
      const n = Number(v) || 0;
      return c.cmp === "newer_than" ? days < n : days >= n;
    }
    case "i_wrote_last":
      return c.cmp === "is_false" ? !m.iWroteLast : m.iWroteLast;
    case "vip": {
      const vip = ctx.vipAddresses.has(normalizeAddress(m.fromAddress));
      return c.cmp === "is_false" ? !vip : vip;
    }
  }
}

/** IF/AND/OR chain: AND binds tighter than OR. Empty rules never match. */
export function evalRules(rules: RuleCondition[], m: RuleMessage, ctx: RuleContext): boolean {
  if (!rules.length) return false;
  const groups: RuleCondition[][] = [[]];
  rules.forEach((r, i) => {
    if (i > 0 && r.op === "OR") groups.push([]);
    groups[groups.length - 1].push(r);
  });
  return groups.some((g) => g.length > 0 && g.every((c) => evalCondition(c, m, ctx)));
}

export type BoxDef = { id: number; name: string; enabled: boolean; alsoShow: boolean; rules: RuleCondition[] };

/** A mail lands in the first matching box, plus every "also show in" box that matches. */
export function assignBoxes(boxes: BoxDef[], m: RuleMessage, ctx: RuleContext): { boxId: number; reason: string }[] {
  const out: { boxId: number; reason: string }[] = [];
  let exclusiveTaken = false;
  for (const b of boxes) {
    if (!b.enabled) continue;
    if (!b.alsoShow && exclusiveTaken) continue;
    if (!evalRules(b.rules, m, ctx)) continue;
    out.push({ boxId: b.id, reason: describeRules(b.rules) });
    if (!b.alsoShow) exclusiveTaken = true;
  }
  return out;
}

/** Yes/no fields read as one phrase ("Sender is VIP", "No attachment"), not "… is true". */
const BOOL_PHRASES: Partial<Record<RuleCondition["field"], [yes: string, no: string]>> = {
  has_attachment: ["Has attachment", "No attachment"],
  i_wrote_last: ["I wrote last", "I did not write last"],
  vip: ["Sender is VIP", "Sender is not VIP"],
};

export function describeCondition(c: RuleCondition): string {
  const bool = BOOL_PHRASES[c.field];
  if (bool && (c.cmp === "is_true" || c.cmp === "is_false")) return bool[c.cmp === "is_true" ? 0 : 1];
  const needsValue = !["is_missing", "is_present", "is_true", "is_false"].includes(c.cmp);
  return `${FIELD_LABELS[c.field]} ${CMP_LABELS[c.cmp]}${needsValue && c.value ? ` ${c.value}` : c.field === "header" && c.value ? ` ${c.value}` : ""}`;
}

export function describeRules(rules: RuleCondition[]): string {
  return rules.map((r, i) => (i === 0 ? "" : `${r.op.toLowerCase()} `) + describeCondition(r)).join(" · ");
}

/* ---------- Personal filter ---------- */

export type PersonalParts = { toMe: boolean; notOnlyCc: boolean; noLists: boolean; noNoreply: boolean; vipAlways: boolean };

export const PERSONAL_PART_LABELS: Record<keyof PersonalParts, string> = {
  toMe: "To: one of my addresses",
  notOnlyCc: "Not only in CC",
  noLists: "No mailing lists",
  noNoreply: "No no-reply senders",
  vipAlways: "VIPs always shown",
};

export function isPersonal(
  m: { toMe: boolean; ccMe: boolean; fromMe: boolean; listId: string | null; listUnsubscribe: string | null; isNoreply: boolean; vip: boolean },
  parts: PersonalParts,
): boolean {
  if (parts.vipAlways && m.vip) return true;
  if (m.fromMe) return true;
  if (parts.toMe && !(m.toMe || (!parts.notOnlyCc && m.ccMe))) return false;
  if (parts.notOnlyCc && !m.toMe && m.ccMe) return false;
  if (parts.noLists && (m.listId || m.listUnsubscribe)) return false;
  if (parts.noNoreply && m.isNoreply) return false;
  return true;
}

/* ---------- Defaults ---------- */

export const NOREPLY_PATTERNS = "no-reply@*, noreply@*, do-not-reply@*, donotreply@*, notifications@*, notification@*, mailer-daemon@*";
export const RECEIPT_SUBJECTS = "*invoice*, *receipt*, *order*, *rechnung*, *quittung*, *bestellung*, *beleg*, *payment*, *zahlung*";
/** Sender addresses shops and services send bills from (local part). */
export const BILLING_SENDERS = "billing@*, invoice@*, invoices@*, receipts@*, receipt@*, order@*, orders@*, rechnung@*, rechnungen@*, payments@*, buchhaltung@*";
export const KNOWN_SHOPS = "amazon.*, *.amazon.*, paypal.*, *.paypal.*, apple.com, *.apple.com, stripe.com, *.stripe.com, hetzner.com, *.hetzner.com, ebay.*, *.ebay.*, zalando.*, uber.com, *.uber.com";

export const DEFAULT_SMART_BOXES: { key: string; name: string; icon: string; alsoShow: boolean; rules: RuleCondition[] }[] = [
  {
    key: "focus",
    name: "Focus",
    icon: "◎",
    alsoShow: false,
    rules: [
      { op: "IF", field: "recipient", cmp: "contains", value: MY_ADDRESSES },
      { op: "AND", field: "header", cmp: "is_missing", value: "List-Unsubscribe" },
      { op: "AND", field: "header", cmp: "is_missing", value: "List-Id" },
      { op: "AND", field: "sender", cmp: "not_matches", value: NOREPLY_PATTERNS },
      // Mail I sent (also to my own other address) is not incoming mail for me (MAIL-30).
      { op: "AND", field: "sender", cmp: "is_not", value: MY_ADDRESSES },
      { op: "OR", field: "vip", cmp: "is_true" },
    ],
  },
  {
    key: "waiting",
    name: "Waiting for reply",
    icon: "↺",
    alsoShow: true,
    rules: [
      { op: "IF", field: "i_wrote_last", cmp: "is_true" },
      { op: "AND", field: "age_days", cmp: "older_than", value: "2" },
    ],
  },
  {
    key: "receipts",
    name: "Receipts",
    icon: "€",
    alsoShow: true,
    // A receipt word in the subject alone catches replies ("AW: Abrechnungen …"), a shop domain
    // alone catches its marketing: both together, or a receipt word from a no-reply / billing sender.
    rules: [
      { op: "IF", field: "subject", cmp: "matches", value: RECEIPT_SUBJECTS },
      { op: "AND", field: "domain", cmp: "matches", value: KNOWN_SHOPS },
      { op: "OR", field: "subject", cmp: "matches", value: RECEIPT_SUBJECTS },
      { op: "AND", field: "sender", cmp: "matches", value: `${NOREPLY_PATTERNS}, ${BILLING_SENDERS}` },
    ],
  },
  {
    key: "newsletters",
    name: "Newsletters",
    icon: "☰",
    alsoShow: false,
    rules: [{ op: "IF", field: "header", cmp: "is_present", value: "List-Unsubscribe" }],
  },
];

/**
 * Earlier default rules. A default box whose rules are still exactly one of these was never
 * edited, so it moves to the current default; edited boxes are left alone.
 */
export const PREVIOUS_DEFAULT_RULES: Record<string, RuleCondition[][]> = {
  focus: [
    [
      { op: "IF", field: "recipient", cmp: "contains", value: MY_ADDRESSES },
      { op: "AND", field: "header", cmp: "is_missing", value: "List-Unsubscribe" },
      { op: "AND", field: "header", cmp: "is_missing", value: "List-Id" },
      { op: "AND", field: "sender", cmp: "not_matches", value: NOREPLY_PATTERNS },
      { op: "OR", field: "vip", cmp: "is_true" },
    ],
  ],
  receipts: [
    [
      { op: "IF", field: "subject", cmp: "matches", value: RECEIPT_SUBJECTS },
      { op: "OR", field: "domain", cmp: "matches", value: KNOWN_SHOPS },
    ],
  ],
};

const ruleKey = (rules: RuleCondition[]) => JSON.stringify(rules.map((r) => [r.op, r.field, r.cmp, r.value ?? null]));

/** The current default rules for a box that still has an earlier default, else null. */
export function upgradedDefaultRules(key: string | null, rules: RuleCondition[]): RuleCondition[] | null {
  if (!key) return null;
  const old = PREVIOUS_DEFAULT_RULES[key];
  const now = DEFAULT_SMART_BOXES.find((b) => b.key === key);
  if (!old || !now || !old.some((o) => ruleKey(o) === ruleKey(rules))) return null;
  return now.rules;
}
