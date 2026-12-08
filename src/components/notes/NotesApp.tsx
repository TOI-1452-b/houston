"use client";
import "./notes.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Search } from "lucide-react";
import { NoteEditor } from "./NoteEditor";
import { notesApi, type Facets, type NoteFull, type NoteSummary } from "./api";
import { EmptyState } from "@/components/ui/primitives";
import { ScrollArea } from "@/components/ui/layout";
import { cn } from "@/lib/cn";

type Filter = { kind: "all" } | { kind: "folder" | "tag" | "type"; value: string } | { kind: "deleted" };

const TYPE_PILLS: Record<string, string> = { diagram: "Diagrams", sketch: "Sketches", checklist: "Checklists", table: "Tables" };

function when(iso: string) {
  const d = new Date(iso);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  if (now.getTime() - d.getTime() < 6 * 86400_000) return d.toLocaleDateString("en-GB", { weekday: "short" });
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

function groupOf(n: NoteSummary) {
  const d = new Date(n.updatedAt);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return "Today";
  if (now.getTime() - d.getTime() < 7 * 86400_000) return "This week";
  return "Earlier";
}

function metaOf(n: NoteSummary) {
  if (n.isQuick) return "on the overview";
  if (n.locked) return "locked";
  return n.blockTypes.filter((t) => t !== "link").join(" · ") || "text";
}

export function NotesApp({
  initialNotes,
  initialFacets,
  initialNote,
  folders: initialFolders,
  createOnMount,
  deepLinked,
}: {
  initialNotes: NoteSummary[];
  initialFacets: Facets;
  initialNote: NoteFull | null;
  folders: string[];
  createOnMount?: boolean;
  deepLinked?: boolean;
}) {
  const [notes, setNotes] = useState(initialNotes);
  const [facets, setFacets] = useState(initialFacets);
  const [filter, setFilter] = useState<Filter>({ kind: "all" });
  const [q, setQ] = useState("");
  const [selected, setSelected] = useState<NoteFull | null>(initialNote);
  const [mobileEditor, setMobileEditor] = useState(!!initialNote && !!deepLinked);
  const created = useRef(false);
  const folders = useMemo(() => [...new Set([...initialFolders, ...facets.folders.map((f) => f.name)])].sort(), [initialFolders, facets.folders]);

  const params = useMemo(() => {
    const p: Record<string, string | undefined> = { q: q.trim() || undefined };
    if (filter.kind === "folder") p.folder = filter.value;
    if (filter.kind === "tag") p.tag = filter.value;
    if (filter.kind === "type") p.type = filter.value;
    if (filter.kind === "deleted") p.deleted = "1";
    return p;
  }, [q, filter]);

  const reload = useCallback(async () => {
    try {
      const r = await notesApi.list(params);
      setNotes(r.notes);
      setFacets(r.facets);
    } catch {}
  }, [params]);

  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const t = setTimeout(() => void reload(), 180);
    return () => clearTimeout(t);
  }, [reload]);

  useEffect(() => {
    const t = setInterval(() => document.visibilityState === "visible" && void reload(), 10_000);
    return () => clearInterval(t);
  }, [reload]);

  const select = useCallback(async (id: number) => {
    const { note } = await notesApi.get(id);
    setSelected(note);
    setMobileEditor(true);
    window.history.replaceState(null, "", `/notes/${id}`);
  }, []);

  const createNote = useCallback(async () => {
    const { note } = await notesApi.create({ folder: filter.kind === "folder" ? filter.value : null, tags: filter.kind === "tag" ? [filter.value] : [] });
    setSelected(note);
    setMobileEditor(true);
    window.history.replaceState(null, "", `/notes/${note.id}`);
    void reload();
  }, [filter, reload]);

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
    setNotes((ns) => {
      const i = ns.findIndex((x) => x.id === n.id);
      if (i < 0) return ns;
      const copy = [...ns];
      copy[i] = { ...ns[i], ...n };
      return copy.sort((a, b) => +new Date(b.updatedAt) - +new Date(a.updatedAt));
    });
  }, []);

  const onDeleted = useCallback(
    (id: number) => {
      setSelected(null);
      setNotes((ns) => ns.filter((n) => n.id !== id));
      window.history.replaceState(null, "", `/notes`);
      void reload();
    },
    [reload],
  );

  const grouped = useMemo(() => {
    const showPinned = filter.kind !== "deleted" && !q.trim();
    const groups: { label: string; items: NoteSummary[] }[] = [];
    const add = (label: string, n: NoteSummary) => {
      let g = groups.find((x) => x.label === label);
      if (!g) groups.push((g = { label, items: [] }));
      g.items.push(n);
    };
    if (showPinned) for (const n of notes) if (n.pinned || n.isQuick) add("Pinned", n);
    for (const n of notes) if (!showPinned || !(n.pinned || n.isQuick)) add(q.trim() ? "Results" : filter.kind === "deleted" ? "Recently deleted" : groupOf(n), n);
    const order = ["Pinned", "Results", "Recently deleted", "Today", "This week", "Earlier"];
    return groups.sort((a, b) => order.indexOf(a.label) - order.indexOf(b.label));
  }, [notes, filter, q]);

  const pills: { key: string; label: string; n?: number; f: Filter }[] = [
    { key: "all", label: "All", n: facets.all, f: { kind: "all" } },
    ...facets.folders.map((f) => ({ key: `f:${f.name}`, label: f.name, n: f.n, f: { kind: "folder" as const, value: f.name } })),
    ...facets.tags.slice(0, 5).map((t) => ({ key: `t:${t.name}`, label: `#${t.name}`, n: t.n, f: { kind: "tag" as const, value: t.name } })),
    ...facets.blockTypes
      .filter((b) => TYPE_PILLS[b.name])
      .sort((a, b) => Object.keys(TYPE_PILLS).indexOf(a.name) - Object.keys(TYPE_PILLS).indexOf(b.name))
      .map((b) => ({ key: `y:${b.name}`, label: TYPE_PILLS[b.name], n: b.n, f: { kind: "type" as const, value: b.name } })),
    ...(facets.deleted ? [{ key: "deleted", label: "Recently deleted", n: facets.deleted, f: { kind: "deleted" as const } }] : []),
  ];
  const pillKey = (f: Filter) => (f.kind === "all" ? "all" : f.kind === "deleted" ? "deleted" : `${f.kind[0]}:${f.value}`);
  const activeKey = pillKey(filter);

  return (
    <div className="notes-shell flex h-full min-h-0 gap-3 px-[clamp(16px,3vw,40px)] pt-4 pb-5">
      <aside
        aria-label="Notes"
        className={cn(
          "notes-list bg-card border-border flex min-h-0 min-w-0 flex-col rounded-[24px] border md:w-[320px] md:min-w-[260px] md:shrink-0",
          mobileEditor && selected ? "hidden md:flex" : "flex w-full",
        )}
      >
        <div className="border-border flex shrink-0 flex-col gap-2.5 border-b px-3.5 pt-3.5 pb-2.5">
          <label className="bg-ground flex items-center gap-2 rounded-full border border-[#2E2E2B] px-3.5 py-[7px]">
            <Search size={14} className="text-muted shrink-0" aria-hidden="true" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search notes, #tags, checklists"
              aria-label="Search notes"
              className="text-text min-w-0 flex-1 border-0 bg-transparent text-[14px] outline-none"
            />
          </label>
          <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Filter">
            {pills.map((p) => (
              <button
                key={p.key}
                type="button"
                role="tab"
                aria-selected={activeKey === p.key}
                onClick={() => setFilter(activeKey === p.key && p.key !== "all" ? { kind: "all" } : p.f)}
                className={cn(
                  "cursor-pointer rounded-full border-0 px-[11px] py-1 text-[12px] transition-colors",
                  activeKey === p.key ? "bg-text text-ground" : "bg-chip text-[#C9C6BE] hover:text-text",
                )}
              >
                {p.label} {p.n !== undefined && <span className="font-mono text-[10px] opacity-70">{p.n}</span>}
              </button>
            ))}
          </div>
        </div>
        <ScrollArea className="flex-1 p-2" label="Note list">
          {!notes.length && <EmptyState className="px-3" text={q ? "No notes match." : filter.kind === "deleted" ? "Nothing deleted." : "No notes yet."} />}
          {grouped.map((g) => (
            <div key={g.label} className="flex flex-col">
              <span className="lbl block px-3 pt-3 pb-1.5 first:pt-1.5">{g.label}</span>
              {g.items.map((n) => (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => void select(n.id)}
                  aria-current={selected?.id === n.id ? "true" : undefined}
                  className={cn(
                    "flex w-full cursor-pointer flex-col gap-0.5 rounded-[14px] border-0 px-3 py-2.5 text-left transition-colors",
                    selected?.id === n.id ? "bg-chip" : "hover:bg-[#1C1C1B] bg-transparent",
                  )}
                >
                  <span className={cn("text-text truncate text-[14px]", (n.pinned || n.isQuick) && "font-medium")}>{n.title}</span>
                  <span className="text-muted truncate text-[12px]">
                    <span className="font-mono text-[11px]">{when(n.updatedAt)}</span> · {n.snippet || "No text"}
                  </span>
                  <span className="text-faint font-mono text-[10px]">
                    {metaOf(n)}
                    {n.updatedBy === "claude_mcp" ? " · edited by Claude" : ""}
                  </span>
                </button>
              ))}
            </div>
          ))}
        </ScrollArea>
      </aside>

      <article
        aria-label="Editor"
        className={cn(
          "notes-editor-card bg-card border-border min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-[24px] border",
          mobileEditor && selected ? "flex" : "hidden md:flex",
        )}
      >
        {selected ? (
          <>
            <button
              type="button"
              className="tb note-noprint m-2 mb-0 w-fit gap-1.5 text-[12px] md:hidden"
              onClick={() => {
                setMobileEditor(false);
                void reload();
              }}
            >
              <ArrowLeft size={14} /> All notes
            </button>
            <NoteEditor key={selected.id} note={selected} folders={folders} onChange={onChange} onDeleted={onDeleted} />
          </>
        ) : (
          <EmptyState className="items-center" text="Pick a note or create a new one." />
        )}
      </article>
    </div>
  );
}

export function NewNoteButton() {
  return (
    <button
      type="button"
      onClick={() => window.dispatchEvent(new Event("notes:new"))}
      className="bg-text text-ground cursor-pointer rounded-full border-0 px-3.5 py-2 text-[13px] font-medium whitespace-nowrap hover:bg-white"
    >
      + New note
    </button>
  );
}
