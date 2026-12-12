// Search syntax (VITA-126): free text + from: to: has:attachment before: after: box: account:
// is:unread is:flagged. Pure parser, unit tested; SQL is built in list.ts.

export type MailQuery = {
  text: string;
  from: string[];
  to: string[];
  hasAttachment: boolean;
  before: Date | null;
  after: Date | null;
  box: string | null;
  account: string | null;
  unread: boolean;
  flagged: boolean;
};

const TOKEN = /(\w+):("([^"]*)"|(\S+))|"([^"]*)"|(\S+)/g;

function parseDate(s: string): Date | null {
  // 2026-12-01, 2026/12/01, 1.12.2026
  const de = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(s);
  const d = de ? new Date(Number(de[3]), Number(de[2]) - 1, Number(de[1])) : new Date(s.replace(/\//g, "-"));
  return Number.isNaN(d.getTime()) ? null : d;
}

export function parseMailQuery(input: string): MailQuery {
  const q: MailQuery = {
    text: "",
    from: [],
    to: [],
    hasAttachment: false,
    before: null,
    after: null,
    box: null,
    account: null,
    unread: false,
    flagged: false,
  };
  const words: string[] = [];
  for (const m of input.matchAll(TOKEN)) {
    if (m[1]) {
      const key = m[1].toLowerCase();
      const val = (m[3] ?? m[4] ?? "").trim();
      switch (key) {
        case "from":
          if (val) q.from.push(val.toLowerCase());
          continue;
        case "to":
          if (val) q.to.push(val.toLowerCase());
          continue;
        case "has":
          if (/^attach/.test(val.toLowerCase())) q.hasAttachment = true;
          continue;
        case "before":
          q.before = parseDate(val);
          continue;
        case "after":
          q.after = parseDate(val);
          continue;
        case "box":
          q.box = val.toLowerCase();
          continue;
        case "account":
          q.account = val.toLowerCase();
          continue;
        case "is":
          if (val === "unread") q.unread = true;
          if (val === "flagged" || val === "starred") q.flagged = true;
          continue;
        default:
          words.push(m[0]); // e.g. "re:" in a subject
          continue;
      }
    }
    words.push(m[5] ?? m[6] ?? "");
  }
  q.text = words.filter(Boolean).join(" ").trim();
  return q;
}

export function isEmptyQuery(q: MailQuery): boolean {
  return !q.text && !q.from.length && !q.to.length && !q.hasAttachment && !q.before && !q.after && !q.box && !q.account && !q.unread && !q.flagged;
}

/** `%text%` for ILIKE with the user's own `%`, `_` and `\\` matched literally (MAIL-32). */
export function likeEsc(s: string): string {
  return `%${s.replace(/[\\%_]/g, (c) => "\\" + c)}%`;
}

/** True when a search text has something to match (a letter or digit). */
export function hasSearchableText(s: string): boolean {
  return /[\p{L}\p{N}]/u.test(s);
}
