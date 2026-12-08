// URL state of the inbox (shared by the page, the list API and the client).
import type { MailSort } from "@/server/mail/list";

export type InboxState = {
  box: string | null;
  account: number | null;
  folder: string | null;
  unread: boolean;
  toMe: boolean;
  attachments: boolean;
  vip: boolean;
  /** null = the default sort from settings. */
  sort: MailSort | null;
  q: string | null;
  thread: number | null;
};

const SORTS = new Set<MailSort>(["newest", "oldest_unanswered", "importance", "sender"]);
const FOLDERS = new Set(["inbox", "sent", "drafts", "archive", "spam", "trash"]);

type Source = URLSearchParams | Record<string, string | string[] | undefined>;

function get(sp: Source, k: string): string | null {
  if (sp instanceof URLSearchParams) return sp.get(k);
  const v = sp[k];
  return (Array.isArray(v) ? v[0] : v) ?? null;
}

export function parseInbox(sp: Source): InboxState {
  const sort = get(sp, "sort") as MailSort | null;
  const folder = get(sp, "folder");
  return {
    box: get(sp, "box"),
    account: Number(get(sp, "account")) || null,
    folder: folder && FOLDERS.has(folder) ? folder : null,
    unread: get(sp, "unread") === "1",
    toMe: get(sp, "tome") === "1",
    attachments: get(sp, "att") === "1",
    vip: get(sp, "vip") === "1",
    sort: sort && SORTS.has(sort) ? sort : null,
    q: get(sp, "q")?.trim() || null,
    thread: Number(get(sp, "thread")) || null,
  };
}

export function toSearch(s: Partial<InboxState>): string {
  const sp = new URLSearchParams();
  if (s.q) sp.set("q", s.q);
  if (s.box) sp.set("box", s.box);
  if (s.account) sp.set("account", String(s.account));
  if (s.folder) sp.set("folder", s.folder);
  if (s.unread) sp.set("unread", "1");
  if (s.toMe) sp.set("tome", "1");
  if (s.attachments) sp.set("att", "1");
  if (s.vip) sp.set("vip", "1");
  if (s.sort) sp.set("sort", s.sort);
  if (s.thread) sp.set("thread", String(s.thread));
  return sp.toString();
}
