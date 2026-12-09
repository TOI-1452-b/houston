// Notes list filter (VITA-142). One shape for the URL, the server page and the client list.
// Folders, tags and content types are separate controls (ux-rules 4.1), all kept in the URL.

export type NotesFilter = {
  q?: string;
  folder?: string;
  tag?: string;
  /** Content type: checklist | table | diagram | sketch | image | file | code */
  has?: string;
  deleted?: boolean;
  /** True when anything narrows the list. */
  active: boolean;
};

export const TYPE_LABELS: Record<string, string> = {
  checklist: "Checklists",
  table: "Tables",
  diagram: "Diagrams",
  sketch: "Sketches",
  image: "Images",
  file: "Files",
  code: "Code",
};

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)?.trim() || undefined;

export function makeFilter(f: Omit<NotesFilter, "active">): NotesFilter {
  // Recently deleted is its own view: folder/tag/type filters don't apply there.
  const live = !f.deleted;
  const out: NotesFilter = {
    q: f.q?.trim() || undefined,
    folder: (live && f.folder) || undefined,
    tag: (live && f.tag) || undefined,
    has: (live && f.has) || undefined,
    deleted: f.deleted || undefined,
    active: false,
  };
  out.active = !!(out.q || out.folder || out.tag || out.has || out.deleted);
  return out;
}

export function filterFromParams(sp: Record<string, string | string[] | undefined>): NotesFilter {
  return makeFilter({
    q: one(sp.q),
    folder: one(sp.folder),
    tag: one(sp.tag)?.replace(/^#/, ""),
    has: one(sp.has) ?? one(sp.type),
    deleted: one(sp.deleted) === "1",
  });
}

/** Query string for the page URL (without "?"). */
export function filterToQuery(f: NotesFilter): string {
  const p = new URLSearchParams();
  if (f.q) p.set("q", f.q);
  if (f.deleted) p.set("deleted", "1");
  else {
    if (f.folder) p.set("folder", f.folder);
    if (f.tag) p.set("tag", f.tag);
    if (f.has) p.set("has", f.has);
  }
  return p.toString();
}

/** Params for GET /api/notes. */
export function filterToApi(f: NotesFilter): Record<string, string | undefined> {
  return f.deleted
    ? { q: f.q, deleted: "1" }
    : { q: f.q, folder: f.folder, tag: f.tag, has: f.has };
}
