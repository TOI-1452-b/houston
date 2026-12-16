"use client";
import "./notes.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ChevronDown, Plus, Search, X } from "lucide-react";
import { NoteEditor } from "./NoteEditor";
import { notesApi, type Facets, type NoteFull, type NoteSummary } from "./api";
import { TYPE_LABELS, filterToApi, filterToQuery, makeFilter, type NotesFilter } from "./filter";
import { ScrollArea } from "@/components/ui/layout";
import { PillButton } from "@/components/ui/primitives";
import { useDatePrefs, useFormatDate, useFormatTime } from "@/components/ui/date";
import { cn } from "@/lib/cn";

const DELETED = "__deleted";

function groupOf(n: NoteSummary) {
  const d = new Date(n.updatedAt);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return "Today";
  if (now.getTime() - d.getTime() < 7 * 86400_000) return "This week";
  return "Earlier";
}

/** A note nobody wrote anything into yet (shown only while it is open, discarded when left). */
export function isBlank(n: Pick<NoteSummary, "title" | "snippet" | "blockTypes" | "isQuick" | "locked">) {
  return !n.isQuick && !n.locked && (!n.title || n.title === "Untitled") && !n.snippet && !n.blockTypes.length;
}

const KIND_WORDS: Record<string, string> = {
  checklist: "checklist",
  list: "list",
  table: "table",
  diagram: "diagram",
  sketch: "sketch",
  image: "image",
  file: "file",
  code: "code",
};

/** "Checklist, table and sketch" — what is inside, in words. */
function contentOf(n: NoteSummary) {
  if (n.isQuick) return "On the overview";
  if (n.locked) return "Locked";
  const words = n.blockTypes.map((t) => KIND_WORDS[t]).filter(Boolean);
  if (!words.length) return "";
  const s = words.length > 1 ? `${words.slice(0, -1).join(", ")} and ${words.at(-1)}` : words[0];
  return s[0].toUpperCase() + s.slice(1);
}

function pathFor(id: number | null, f: NotesFilter) {
  const qs = filterToQuery(f);
  return `${id ? `/notes/${id}` : "/notes"}${qs ? `?${qs}` : ""}`;
}

export function NotesApp({
  initialNotes,
  initialFacets,
  initialNote,
  initialFilter,
  folders: initialFolders,
  createOnMount,
  deepLinked,
}: {
  initialNotes: NoteSummary[];
  initialFacets: Facets;
  initialNote: NoteFull | null;
  initialFilter: NotesFilter;
  folders: string[];
  createOnMount?: boolean;
  deepLinked?: boolean;
}) {
  const [notes, setNotes] = useState(initialNotes);
  const [facets, setFacets] = useState(initialFacets);
  const [filter, setFilterState] = useState<NotesFilter>(initialFilter);
  const [q, setQ] = useState(initialFilter.q ?? "");
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState<NoteFull | null>(initialNote);
  const [mobileEditor, setMobileEditor] = useState(!!initialNote && !!deepLinked);
  const created = useRef(false);
  /** A note just created here: its title gets the caret once its editor is on screen (QA NOTES-2). */
  const focusTitleFor = useRef<number | null>(null);
  const selectedRef = useRef(selected);
  const filterRef = useRef(filter);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const reqId = useRef(0);
  const fmtDate = useFormatDate();
  const fmtTime = useFormatTime();
  const prefs = useDatePrefs();
  const folders = useMemo(() => [...new Set([...initialFolders, ...facets.folders.map((f) => f.name)])].sort(), [initialFolders, facets.folders]);

  useEffect(() => {
    selectedRef.current = selected;
    if (!selected || focusTitleFor.current !== selected.id) return;
    // The editor mounts with this render (key = note id); wait a frame for the textarea.
    const raf = requestAnimationFrame(() => {
      focusTitleFor.current = null;
      document.querySelector<HTMLTextAreaElement>("textarea[aria-label='Title']")?.focus();
    });
    return () => cancelAnimationFrame(raf);
  }, [selected]);
  useEffect(() => {
    filterRef.current = filter;
  }, [filter]);

  const when = useCallback(
    (iso: string) => {
      const d = new Date(iso);
      const now = new Date();
      if (d.toDateString() === now.toDateString()) return fmtTime(d);
      if (now.getTime() - d.getTime() < 6 * 86400_000)
        return new Intl.DateTimeFormat("en-GB", { weekday: "short", timeZone: prefs.timeZone }).format(d);
      return fmtDate(d);
    },
    [fmtDate, fmtTime, prefs.timeZone],
  );

  /** Shows a note in the editor (or the empty state for null) and keeps the URL in step. */
  const show = useCallback((n: NoteFull | null, open: boolean) => {
    setSelected(n);
    if (open) setMobileEditor(true);
    window.history.replaceState(null, "", pathFor(n?.id ?? null, filterRef.current));
  }, []);

  /**
   * Reloads the list for the current filter. With `pickFirst` (the filter changed), the editor
   * moves to the first match when the open note no longer belongs to the list.
   */
  const reload = useCallback(
    async (opts: { pickFirst?: boolean } = {}) => {
      const f = filterRef.current;
      const req = ++reqId.current;
      try {
        const r = await notesApi.list(filterToApi(f));
        if (req !== reqId.current) return; // a newer list request or a new note superseded this one
        const cur = selectedRef.current;
        // A note created a moment ago may be missing from a list fetched just before: keep its row.
        if (!opts.pickFirst && cur && !cur.deletedAt && !r.notes.some((n) => n.id === cur.id) && isBlank(cur)) r.notes.unshift(cur);
        setNotes(r.notes);
        setFacets(r.facets);
        if (opts.pickFirst) {
          if (!cur || !r.notes.some((n) => n.id === cur.id)) {
            const first = r.notes.find((n) => !isBlank(n));
            if (!first) show(null, false);
            else {
              const { note } = await notesApi.get(first.id);
              if (req === reqId.current) show(note, false);
            }
          }
        }
      } catch {
        /* offline: keep the list */
      } finally {
        if (req === reqId.current) setLoading(false);
      }
    },
    [show],
  );

  const setFilter = useCallback(
    (patch: Partial<Omit<NotesFilter, "active">>) => {
      const next = makeFilter({ ...filterRef.current, ...patch });
      filterRef.current = next;
      setFilterState(next);
      setLoading(true);
      window.history.replaceState(null, "", pathFor(selectedRef.current?.id ?? null, next));
      void reload({ pickFirst: true });
    },
    [reload],
  );

  // Search: debounce typing into the filter.
  useEffect(() => {
    const v = q.trim() || undefined;
    if (v === filterRef.current.q) return;
    const t = setTimeout(() => setFilter({ q: v }), 200);
    return () => clearTimeout(t);
  }, [q, setFilter]);

  useEffect(() => {
    const t = setInterval(() => document.visibilityState === "visible" && void reload(), 10_000);
    return () => clearInterval(t);
  }, [reload]);

  const select = useCallback(
    async (id: number) => {
      if (id === selectedRef.current?.id) {
        setMobileEditor(true);
        return;
      }
      const { note } = await notesApi.get(id);
      show(note, true);
    },
    [show],
  );

  const createNote = useCallback(async () => {
    const cur = selectedRef.current;
    // An empty new note is already open: reuse it instead of stacking up "Untitled" notes.
    if (cur && isBlank(cur) && !cur.deletedAt) {
      setMobileEditor(true);
      document.querySelector<HTMLTextAreaElement>("textarea[aria-label='Title']")?.focus();
      return;
    }
    const f = filterRef.current;
    const { note } = await notesApi.create({ folder: f.folder ?? null, tags: f.tag ? [f.tag] : [] });
    reqId.current++; // lists fetched before this note existed must not replace the list
    setLoading(false);
    setNotes((ns) => [note, ...ns]);
    focusTitleFor.current = note.id;
    show(note, true);
  }, [show]);

  useEffect(() => {
    const h = () => void createNote();
    window.addEventListener("notes:new", h);
    return () => window.removeEventListener("notes:new", h);
  }, [createNote]);

  useEffect(() => {
    if (createOnMount && !created.current) {
      created.current = true;
      void createNote();
    }
  }, [createOnMount, createNote]);

  // Keep the row of the open note in sync while typing.
  const onChange = useCallback((n: NoteFull) => {
    setSelected((s) => (s && s.id === n.id ? n : s));
    setNotes((ns) => {
      const i = ns.findIndex((x) => x.id === n.id);
      if (i < 0) return ns;
      const copy = [...ns];
      copy[i] = { ...ns[i], ...n };
      return copy.sort((a, b) => +new Date(b.updatedAt) - +new Date(a.updatedAt));
    });
  }, []);

  // Delete goes straight to Recently deleted; the toast offers Undo instead of a confirm dialog (QA NOTES-4).
  const [undo, setUndo] = useState<{ id: number; title: string } | null>(null);
  useEffect(() => {
    if (!undo) return;
    const t = setTimeout(() => setUndo(null), 8000);
    return () => clearTimeout(t);
  }, [undo]);

  const onDeleted = useCallback(
    (id: number) => {
      const title = selectedRef.current?.id === id ? selectedRef.current.title : "";
      setNotes((ns) => ns.filter((n) => n.id !== id));
      show(null, false);
      setUndo({ id, title });
      void reload({ pickFirst: true });
    },
    [reload, show],
  );

  const undoDelete = useCallback(async () => {
    if (!undo) return;
    setUndo(null);
    await notesApi.restore(undo.id);
    const { note } = await notesApi.get(undo.id);
    show(note, true);
    void reload();
  }, [undo, reload, show]);

  // The editor dropped an empty note when it was left.
  const onDiscarded = useCallback((id: number) => {
    setNotes((ns) => ns.filter((n) => n.id !== id));
    setFacets((f) => ({ ...f, all: Math.max(0, f.all - 1) }));
  }, []);

  const visible = useMemo(() => notes.filter((n) => n.id === selected?.id || !isBlank(n)), [notes, selected?.id]);

  const grouped = useMemo(() => {
    const showPinned = !filter.deleted && !filter.q;
    const groups: { label: string; items: NoteSummary[] }[] = [];
    const add = (label: string, n: NoteSummary) => {
      let g = groups.find((x) => x.label === label);
      if (!g) groups.push((g = { label, items: [] }));
      g.items.push(n);
    };
    if (showPinned) for (const n of visible) if (n.pinned || n.isQuick) add("Pinned", n);
    for (const n of visible)
      if (!showPinned || !(n.pinned || n.isQuick)) add(filter.q ? "Results" : filter.deleted ? "Recently deleted" : groupOf(n), n);
    const order = ["Pinned", "Results", "Recently deleted", "Today", "This week", "Earlier"];
    return groups.sort((a, b) => order.indexOf(a.label) - order.indexOf(b.label));
  }, [visible, filter]);

  const clearFilters = () => {
    setQ("");
    setFilter({ q: undefined, folder: undefined, tag: undefined, has: undefined, deleted: undefined });
  };

  // Arrow keys move between notes in the list.
  const onListKey = (e: React.KeyboardEvent) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const rows = [...(listRef.current?.querySelectorAll<HTMLButtonElement>("[data-note-row]") ?? [])];
    if (!rows.length) return;
    e.preventDefault();
    const i = rows.indexOf(document.activeElement as HTMLButtonElement);
    const next = e.key === "ArrowDown" ? Math.min(rows.length - 1, i + 1) : Math.max(0, i < 0 ? 0 : i - 1);
    rows[next].focus();
  };

  const typeOptions = facets.blockTypes
    .filter((b) => TYPE_LABELS[b.name])
    .sort((a, b) => Object.keys(TYPE_LABELS).indexOf(a.name) - Object.keys(TYPE_LABELS).indexOf(b.name));
  if (filter.has && !typeOptions.some((t) => t.name === filter.has)) typeOptions.push({ name: filter.has, n: 0 });
  const tagOptions = [...facets.tags];
  if (filter.tag && !tagOptions.some((t) => t.name === filter.tag)) tagOptions.push({ name: filter.tag, n: 0 });

  const filteredOut = filter.active && !visible.length;

  return (
    <div className="notes-shell flex min-h-0 flex-1 gap-3">
      <aside
        aria-label="Notes"
        className={cn(
          "notes-list bg-card border-border rounded-card flex min-h-0 min-w-0 flex-col border md:w-[320px] md:min-w-[260px] md:shrink-0",
          mobileEditor && selected ? "hidden md:flex" : "flex w-full",
        )}
      >
        <div className="border-border flex shrink-0 flex-col gap-2 border-b p-3">
          <label data-field="" className="bg-inner border-border hover:border-border-strong flex h-9 items-center rounded-full gap-2 border px-3 transition-colors duration-150">
            <Search size={14} className="text-muted shrink-0" aria-hidden="true" />
            <input
              ref={searchRef}
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape" && q) {
                  e.stopPropagation();
                  setQ("");
                }
              }}
              placeholder="Search, #tag or has:sketch"
              aria-label="Search notes"
              className="text-text placeholder:text-faint min-w-0 flex-1 border-0 bg-transparent text-[14px] outline-none focus-visible:outline-none [&::-webkit-search-cancel-button]:hidden"
            />
            {q && (
              <button type="button" aria-label="Clear search" title="Clear search" className="text-muted hover:text-text rounded-chip -mr-1 cursor-pointer border-0 bg-transparent p-1 transition-colors duration-150" onClick={() => setQ("")}>
                <X size={14} />
              </button>
            )}
          </label>
          <div className="flex min-w-0 gap-1.5" role="group" aria-label="Filter notes">
            <FilterSelect
              label="Folder"
              value={filter.deleted ? DELETED : (filter.folder ?? "")}
              onChange={(v) => (v === DELETED ? setFilter({ deleted: true }) : setFilter({ folder: v || undefined, deleted: undefined }))}
            >
              <option value="">All folders</option>
              {facets.folders.map((f) => (
                <option key={f.name} value={f.name}>
                  {f.name}
                </option>
              ))}
              {(facets.deleted > 0 || filter.deleted) && <option value={DELETED}>Recently deleted ({facets.deleted})</option>}
            </FilterSelect>
            <FilterSelect label="Tag" value={filter.tag ?? ""} disabled={filter.deleted} onChange={(v) => setFilter({ tag: v || undefined })}>
              <option value="">All tags</option>
              {tagOptions.map((t) => (
                <option key={t.name} value={t.name}>
                  #{t.name}
                </option>
              ))}
            </FilterSelect>
            <FilterSelect label="Content" value={filter.has ?? ""} disabled={filter.deleted} onChange={(v) => setFilter({ has: v || undefined })}>
              <option value="">All types</option>
              {typeOptions.map((t) => (
                <option key={t.name} value={t.name}>
                  {TYPE_LABELS[t.name] ?? t.name}
                </option>
              ))}
            </FilterSelect>
          </div>
        </div>
        <ScrollArea className={cn("flex-1 p-2 transition-opacity", loading && "opacity-60")} label="Note list">
          <div ref={listRef} onKeyDown={onListKey} aria-busy={loading || undefined}>
            {!visible.length && (
              <div className="flex flex-col items-start gap-3 px-3 py-6 text-[14px]">
                <span className="text-muted">
                  {loading
                    ? "Searching…"
                    : filter.deleted
                      ? filter.q
                        ? "Nothing deleted matches this search."
                        : "Nothing in Recently deleted."
                      : filteredOut
                        ? "No notes match these filters."
                        : "No notes yet. Write the first one."}
                </span>
                {!loading &&
                  (filteredOut ? (
                    <PillButton type="button" size="sm" onClick={clearFilters}>
                      Clear filter
                    </PillButton>
                  ) : (
                    <PillButton type="button" size="sm" onClick={() => void createNote()}>
                      <Plus size={14} aria-hidden="true" /> New note
                    </PillButton>
                  ))}
              </div>
            )}
            {grouped.map((g) => (
              <div key={g.label} className="flex flex-col">
                <span className="lbl block px-3 pt-3 pb-1.5 first:pt-1.5">{g.label}</span>
                {g.items.map((n) => {
                  const blank = isBlank(n);
                  const content = contentOf(n);
                  return (
                    <button
                      key={n.id}
                      type="button"
                      data-note-row
                      onClick={() => void select(n.id)}
                      aria-current={selected?.id === n.id ? "true" : undefined}
                      className={cn(
                        "rounded-inner flex w-full min-w-0 cursor-pointer flex-col gap-0.5 border-0 border-l-2 px-3 py-2.5 text-left transition-colors duration-150",
                        selected?.id === n.id ? "bg-card-hover border-accent" : "hover:bg-card-hover border-transparent bg-transparent",
                      )}
                    >
                      <span
                        title={n.title}
                        className={cn("line-clamp-2 text-[14px] break-words", blank ? "text-muted" : "text-text", (n.pinned || n.isQuick) && "font-medium")}
                      >
                        {blank ? "New note" : n.title}
                      </span>
                      <span className="text-muted min-w-0 truncate text-[12px]">
                        <time dateTime={n.updatedAt} className="num font-mono text-[12px]">
                          {when(n.updatedAt)}
                        </time>
                        {n.snippet ? `, ${n.snippet}` : ""}
                      </span>
                      {(content || n.updatedBy === "claude_mcp") && (
                        <span className="text-faint truncate text-[12px]">
                          {content}
                          {n.updatedBy === "claude_mcp" ? (content ? ", edited by Claude" : "Edited by Claude") : ""}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
        </ScrollArea>
      </aside>

      <article
        aria-label="Editor"
        className={cn(
          "notes-editor-card bg-card border-border rounded-card min-h-0 min-w-0 flex-1 flex-col overflow-hidden border",
          mobileEditor && selected ? "flex" : "hidden md:flex",
        )}
      >
        {selected ? (
          <>
            <button
              type="button"
              className="tb note-noprint m-2 mb-0 w-fit gap-1.5 text-[13px] md:hidden"
              onClick={() => {
                setMobileEditor(false);
                void reload();
              }}
            >
              <ArrowLeft size={14} aria-hidden="true" /> All notes
            </button>
            <NoteEditor
              key={selected.id}
              note={selected}
              folders={folders}
              onChange={onChange}
              onDeleted={onDeleted}
              onDiscarded={onDiscarded}
            />
          </>
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
            <span className="text-muted text-[14px]">{filteredOut ? "No note matches these filters." : "No note open."}</span>
            <PillButton type="button" size="sm" onClick={() => void createNote()}>
              <Plus size={14} aria-hidden="true" /> New note
            </PillButton>
          </div>
        )}
      </article>
      <div aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-6 z-50 flex justify-center px-4">
        {undo && (
          <div
            role="status"
            data-glass=""
            className="border-border-strong shadow-overlay pointer-events-auto rounded-full bg-(--color-card) flex max-w-full items-center gap-4 border px-4 py-2.5 text-[13px]"
          >
            <span className="min-w-0 truncate">
              {undo.title ? `“${undo.title}” moved to Recently deleted` : "Note moved to Recently deleted"}
            </span>
            <button
              type="button"
              className="text-accent-text rounded-chip shrink-0 cursor-pointer text-[13px] font-medium underline underline-offset-4"
              onClick={() => void undoDelete()}
            >
              Undo
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

/** Native select styled as a compact filter control; looks selected while it narrows the list. */
function FilterSelect({
  label,
  value,
  onChange,
  disabled,
  children,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  const active = !!value && !disabled;
  return (
    <span className="relative flex min-w-0 flex-1">
      <select
        aria-label={label}
        title={label}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        className={cn(
          "h-8 w-full min-w-0 cursor-pointer appearance-none truncate rounded-full border pr-6 pl-3 text-[13px] transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-50",
          active ? "bg-accent-soft border-accent/45 text-accent-text font-medium" : "bg-inner border-border text-text-soft hover:border-border-strong hover:text-text",
        )}
      >
        {children}
      </select>
      <ChevronDown
        size={13}
        aria-hidden="true"
        className={cn("pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2", active ? "text-accent-text" : "text-muted")}
      />
    </span>
  );
}

export function NewNoteButton() {
  return (
    <PillButton type="button" variant="primary" onClick={() => window.dispatchEvent(new Event("notes:new"))}>
      <Plus size={15} aria-hidden="true" /> New note
    </PillButton>
  );
}
