"use client";
import { NodeSelection } from "@tiptap/pm/state";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { EditorContent, useEditor, type Editor, type JSONContent } from "@tiptap/react";
import { Check, ChevronDown, FileDown, FileText, Folder, History, ImageDown, Lock, LockOpen, Pin, PinOff, Plus, RotateCcw, Trash2, X } from "lucide-react";
import type { NoteDoc } from "@/db/schema/notes";
import { noteExtensions } from "./extensions";
import { Toolbar, type MenuAction } from "./Toolbar";
import { notesApi, notesChannel, relTime, type NoteFull, type VersionSummary } from "./api";
import { PdfViewer } from "./PdfViewer";
import { deriveKey, seal, unseal, unsealWithKey, type LockKey } from "./lock";
import { useFormatDate } from "@/components/ui/date";
import { PillButton } from "@/components/ui/primitives";
import { cn } from "@/lib/cn";

const SAVE_DELAY = 1000;
const POLL_MS = 3000;

type Props = {
  note: NoteFull;
  folders?: string[];
  compact?: boolean;
  /** Called after each save or remote refresh with the latest server copy. */
  onChange?: (n: NoteFull) => void;
  onDeleted?: (id: number) => void;
  /** The note was left empty and removed for good (ux-rules 5.1). Only the full editor discards. */
  onDiscarded?: (id: number) => void;
};

const actorLabel = (a: string) => (a === "claude_mcp" ? "Claude via MCP" : a === "system" ? "System" : "You");

export function NoteEditor({ note: initial, folders = [], compact, onChange, onDeleted, onDiscarded }: Props) {
  const router = useRouter();
  const [note, setNote] = useState(initial);
  const [title, setTitle] = useState(initial.title === "Untitled" ? "" : initial.title);
  const [status, setStatus] = useState<"idle" | "pending" | "saving" | "saved" | "error">("idle");
  const [lockKey, setLockKey] = useState<LockKey | null>(null);
  const [panel, setPanel] = useState<null | "lock" | "history" | "export">(null);
  const [, setTick] = useState(0);
  const [pdf, setPdf] = useState<{ url: string; name: string } | null>(null);
  const fmtDate = useFormatDate();
  const fileInput = useRef<HTMLInputElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dirty = useRef(false);
  const saving = useRef<Promise<void> | null>(null);
  const known = useRef(initial.updatedAt);
  const titleRef = useRef(title);
  const lockRef = useRef<LockKey | null>(null);
  const editorRef = useRef<Editor | null>(null);
  /** Nothing typed into the body yet (kept in a ref: the editor may be gone when we leave). */
  const bodyEmpty = useRef(!initial.snippet && !initial.blockTypes.length);
  const noteRef = useRef(initial);
  const leaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const channel = useRef<BroadcastChannel | null>(null);
  const sourceId = useId();

  const readOnly = !!note.deletedAt || (note.locked && !lockKey);

  useEffect(() => {
    titleRef.current = title;
  }, [title]);
  useEffect(() => {
    lockRef.current = lockKey;
  }, [lockKey]);

  const applyServer = useCallback(
    (n: NoteFull) => {
      known.current = n.updatedAt;
      noteRef.current = n;
      setNote(n);
      onChange?.(n);
    },
    [onChange],
  );

  const save = useCallback(async () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const ed = editorRef.current;
    if (!ed || !dirty.current) return;
    if (saving.current) await saving.current;
    dirty.current = false;
    setStatus("saving");
    const run = (async () => {
      try {
        const doc = ed.getJSON() as NoteDoc;
        const key = lockRef.current;
        const body = key ? { title: titleRef.current, cipher: await seal(key, { doc }) } : { title: titleRef.current, doc };
        const { note: n } = await notesApi.update(initial.id, body);
        applyServer(n);
        channel.current?.postMessage({ id: n.id, updatedAt: n.updatedAt, source: sourceId });
        setStatus(dirty.current ? "pending" : "saved");
      } catch {
        dirty.current = true;
        setStatus("error");
      }
    })();
    saving.current = run;
    await run;
    saving.current = null;
  }, [initial.id, applyServer, sourceId]);

  const schedule = useCallback(() => {
    dirty.current = true;
    setStatus("pending");
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void save(), SAVE_DELAY);
  }, [save]);

  const uploadFiles = useCallback(
    async (files: File[], at?: number) => {
      const ed = editorRef.current;
      if (!ed) return;
      for (const f of files) {
        try {
          const { attachment: a } = await notesApi.upload(initial.id, f);
          // Only raster images preview inline; SVG is served as a download (QA NOTES-1), so it's a file chip.
          const node = /^image\/(png|jpe?g|gif|webp|avif)$/i.test(a.mime)
            ? { type: "image", attrs: { src: a.url, alt: a.name } }
            : { type: "fileAttachment", attrs: { attachmentId: a.id, name: a.name, mime: a.mime, size: a.size, href: a.url } };
          if (at !== undefined) ed.chain().focus().insertContentAt(at, node).run();
          else {
            // A just-inserted image/file stays selected; inserting over it would replace it, so the
            // second of several files used to wipe out the first.
            const sel = ed.state.selection;
            if (sel instanceof NodeSelection) ed.commands.setTextSelection(sel.to);
            ed.chain().focus().insertContent(node).run();
          }
        } catch (e) {
          window.alert(e instanceof Error ? e.message : "Upload failed");
        }
      }
    },
    [initial.id],
  );

  const editor = useEditor({
    immediatelyRender: false,
    extensions: noteExtensions({ placeholder: compact ? "Write…" : undefined }),
    content: (initial.doc as JSONContent | null) ?? undefined,
    editable: !initial.deletedAt && !initial.locked,
    // Only user changes save; normalization appended by plugins (trailing paragraph, table fixes) doesn't.
    onUpdate: ({ editor: ed, transaction }) => {
      bodyEmpty.current = ed.isEmpty;
      if (transaction.docChanged) schedule();
    },
    editorProps: {
      attributes: { class: "note-print-body", "aria-label": "Note text" },
      handlePaste: (_view, event) => {
        const dt = event.clipboardData;
        const files = Array.from(dt?.files ?? []);
        if (!files.length || dt?.getData("text/plain") || dt?.getData("text/html")) return false;
        void uploadFiles(files);
        return true;
      },
      handleDrop: (view, event, _slice, moved) => {
        const files = Array.from((event as DragEvent).dataTransfer?.files ?? []);
        if (moved || !files.length) return false;
        const pos = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos;
        void uploadFiles(files, pos);
        return true;
      },
      handleDOMEvents: {
        click: (_view, event) => {
          const a = (event.target as HTMLElement).closest("a");
          if (!a) return false;
          if (a.classList.contains("item-chip")) {
            event.preventDefault();
            router.push(a.getAttribute("href") ?? "/");
            return true;
          }
          const fileBlock = a.closest<HTMLElement>("[data-type=fileAttachment]");
          if (fileBlock || a.classList.contains("file-chip")) {
            // PDFs open in the in-app reader; other files keep the browser default (new tab / download).
            let attrs: { mime?: string | null; name?: string; href?: string } = {};
            try {
              attrs = JSON.parse(fileBlock?.getAttribute("data-attrs") ?? "{}");
            } catch {}
            const name = attrs.name ?? a.textContent ?? "file";
            if (attrs.mime === "application/pdf" || /\.pdf$/i.test(name)) {
              event.preventDefault();
              setPdf({ url: attrs.href || a.getAttribute("href") || "", name });
              return true;
            }
            return false;
          }
          if (event.metaKey || event.ctrlKey || !editorRef.current?.isEditable) {
            event.preventDefault();
            window.open(a.href, "_blank", "noopener");
            return true;
          }
          return false;
        },
      },
    },
  });

  useEffect(() => {
    editorRef.current = editor;
  }, [editor]);

  useEffect(() => {
    editor?.setEditable(!readOnly);
  }, [editor, readOnly]);

  // Slash menu "Image or file" asks the editor to open the picker.
  useEffect(() => {
    const dom = editor?.view.dom;
    if (!dom) return;
    const h = () => fileInput.current?.click();
    dom.addEventListener("notes:pick-file", h);
    return () => dom.removeEventListener("notes:pick-file", h);
  }, [editor]);

  // Live updates: poll the server stamp and listen to other views in this browser.
  const refresh = useCallback(async () => {
    if (dirty.current || saving.current) return;
    try {
      const { note: n } = await notesApi.get(initial.id);
      if (n.updatedAt === known.current || dirty.current) return;
      const ed = editorRef.current;
      let doc = n.doc;
      if (n.locked && lockRef.current && n.cipher) doc = (await unsealWithKey<{ doc: NoteDoc }>(lockRef.current, n.cipher)).doc;
      if (ed && doc) {
        const { from, to } = ed.state.selection;
        ed.commands.setContent(doc as JSONContent, { emitUpdate: false });
        const max = ed.state.doc.content.size;
        ed.commands.setTextSelection({ from: Math.min(from, max), to: Math.min(to, max) });
      }
      setTitle(n.title === "Untitled" ? "" : n.title);
      applyServer(n);
    } catch {
      /* note gone or offline: keep local copy */
    }
  }, [initial.id, applyServer]);

  useEffect(() => {
    channel.current = notesChannel();
    const onMsg = (e: MessageEvent<{ id: number; source: string }>) => {
      if (e.data.id === initial.id && e.data.source !== sourceId) void refresh();
    };
    channel.current?.addEventListener("message", onMsg);
    const poll = setInterval(async () => {
      if (document.visibilityState !== "visible" || dirty.current || saving.current) return;
      try {
        const { updatedAt } = await notesApi.stamp(initial.id);
        if (updatedAt !== known.current) void refresh();
      } catch {}
    }, POLL_MS);
    const tick = setInterval(() => setTick((t) => t + 1), 30_000);
    return () => {
      channel.current?.removeEventListener("message", onMsg);
      channel.current?.close();
      clearInterval(poll);
      clearInterval(tick);
    };
  }, [initial.id, refresh, sourceId]);

  // Leaving the note (other note, filter, tab close): save, or drop it if nothing was written.
  useEffect(() => {
    const isEmpty = () => {
      const n = noteRef.current;
      return !compact && !n.isQuick && !n.locked && !n.deletedAt && !n.pinned && !titleRef.current.trim() && bodyEmpty.current;
    };
    const discard = () => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      // A pending save may still hold text that was deleted again: store the empty state first.
      const wasDirty = dirty.current;
      dirty.current = false;
      void (saving.current ?? Promise.resolve())
        .then(() => (wasDirty ? notesApi.update(initial.id, { title: "", doc: { type: "doc", content: [{ type: "paragraph" }] } as NoteDoc }) : null))
        .then(() => notesApi.discardIfEmpty(initial.id))
        .then((r) => r.discarded && onDiscarded?.(initial.id))
        .catch(() => {});
    };
    const leave = () => {
      if (isEmpty()) discard();
      else if (dirty.current) void save();
    };
    // Dev StrictMode unmounts and remounts once: discard only if no remount follows right away.
    if (leaveTimer.current) clearTimeout(leaveTimer.current);
    leaveTimer.current = null;
    window.addEventListener("pagehide", leave);
    return () => {
      window.removeEventListener("pagehide", leave);
      if (isEmpty()) leaveTimer.current = setTimeout(discard, 0);
      else if (dirty.current) void save();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per note; refs carry the latest state
  }, [save, initial.id]);

  const patchMeta = async (patch: Parameters<typeof notesApi.update>[1]) => {
    const { note: n } = await notesApi.update(initial.id, patch);
    applyServer(n);
    channel.current?.postMessage({ id: n.id, updatedAt: n.updatedAt, source: sourceId });
  };

  /* ---------- lock ---------- */

  const unlock = async (pass: string) => {
    if (!note.cipher) return "Nothing to unlock";
    try {
      const { data, key } = await unseal<{ doc: NoteDoc }>(pass, note.cipher);
      setLockKey(key);
      editor?.commands.setContent(data.doc as JSONContent, { emitUpdate: false });
      return null;
    } catch {
      return "Wrong passphrase";
    }
  };

  const lock = async (pass: string) => {
    if (!editor) return;
    if (dirty.current) await save();
    const key = await deriveKey(pass);
    const cipher = await seal(key, { doc: editor.getJSON() });
    await patchMeta({ title: titleRef.current, locked: true, cipher });
    setLockKey(key);
    setPanel(null);
  };

  const lockNow = async () => {
    if (dirty.current) await save();
    setLockKey(null);
    editor?.commands.setContent({ type: "doc", content: [{ type: "paragraph" }] }, { emitUpdate: false });
  };

  const removeLock = async () => {
    if (!editor) return;
    await patchMeta({ title: titleRef.current, locked: false, doc: editor.getJSON() as NoteDoc, cipher: null });
    setLockKey(null);
    setPanel(null);
  };

  /* ---------- export ---------- */

  const exportImage = async () => {
    const el = document.querySelector<HTMLElement>(`[data-note-print="${initial.id}"]`);
    if (!el) return;
    const { toPng } = await import("html-to-image");
    const url = await toPng(el, { backgroundColor: getComputedStyle(document.body).backgroundColor, pixelRatio: 2, filter: (n) => !(n instanceof HTMLElement && n.classList.contains("note-block-bar")) });
    const a = document.createElement("a");
    a.href = url;
    a.download = `${(titleRef.current || "note").replace(/[^\w\- ]+/g, "")}.png`;
    a.click();
    setPanel(null);
  };

  const onFiles = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = "";
    if (files.length) void uploadFiles(files);
  };

  const statusText =
    status === "saving" ? "Saving…" : status === "pending" ? "Editing…" : status === "error" ? "Not saved, retrying on next edit" : null;
  // "Edited …" only once the note changed after it was created (a new note has nothing to report).
  const edited = +new Date(note.updatedAt) - +new Date(note.createdAt) > 60_000;
  const editedText = edited ? `Edited ${relTime(note.updatedAt)}${note.updatedBy === "claude_mcp" ? " by Claude" : ""}` : null;

  const deleteNote = async () => {
    await notesApi.remove(initial.id);
    onDeleted?.(initial.id);
  };

  const menuActions: MenuAction[] = compact
    ? []
    : [
        ...(!note.isQuick
          ? [
              {
                key: "lock",
                label: note.locked ? "Lock settings" : "Lock with passphrase",
                icon: note.locked ? <LockOpen size={14} /> : <Lock size={14} />,
                pressed: panel === "lock",
                onSelect: () => setPanel(panel === "lock" ? null : "lock"),
              },
            ]
          : []),
        { key: "history", label: "Version history", icon: <History size={14} />, pressed: panel === "history", onSelect: () => setPanel(panel === "history" ? null : "history") },
        {
          key: "md",
          label: "Export as Markdown",
          icon: <FileText size={14} />,
          disabled: note.locked,
          onSelect: () => {
            const a = document.createElement("a");
            a.href = `/api/notes/${initial.id}/export`;
            a.click();
          },
        },
        { key: "pdf", label: "Export as PDF", icon: <FileDown size={14} />, onSelect: () => setTimeout(() => window.print(), 50) },
        { key: "png", label: "Export as image", icon: <ImageDown size={14} />, onSelect: () => void exportImage() },
        ...(!note.isQuick ? [{ key: "delete", label: "Delete note", icon: <Trash2 size={14} />, danger: true, onSelect: () => void deleteNote() }] : []),
      ];

  if (note.locked && !lockKey && !note.deletedAt) {
    return <LockScreen title={note.title} onUnlock={unlock} compact={compact} />;
  }

  return (
    <div className={cn("flex min-h-0 flex-1 flex-col", compact && "note-compact")}>
      <input ref={fileInput} type="file" multiple hidden onChange={onFiles} />
      {pdf && <PdfViewer url={pdf.url} name={pdf.name} onClose={() => setPdf(null)} />}
      {editor && !readOnly && (
        <div className={cn("border-border min-w-0 border-b", compact && "-mx-1")}>
          <Toolbar
            editor={editor}
            onPickFile={() => fileInput.current?.click()}
            compact={compact}
            menuActions={menuActions}
            trailing={
              !compact && !note.isQuick ? (
                <button
                  type="button"
                  className="tb note-noprint"
                  title={note.pinned ? "Unpin note" : "Pin note to the top"}
                  aria-label={note.pinned ? "Unpin note" : "Pin note"}
                  aria-pressed={note.pinned}
                  onClick={() => patchMeta({ pinned: !note.pinned })}
                >
                  {note.pinned ? <PinOff size={15} /> : <Pin size={15} />}
                </button>
              ) : null
            }
          />
        </div>
      )}

      {panel === "lock" && !compact && (
        <LockPanel locked={note.locked} onLock={lock} onLockNow={lockNow} onRemove={removeLock} onClose={() => setPanel(null)} />
      )}

      <div className="flex min-h-0 flex-1">
        <div
          className={cn("notes-editor-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain", compact ? "px-1 pt-3" : "px-[clamp(20px,4vw,56px)] pt-7 pb-12")}
          style={{ scrollbarWidth: "thin" }}
        >
          <div className="note-print" data-note-print={initial.id}>
            {note.deletedAt && (
              <div className="note-noprint bg-inner border-line text-muted rounded-inner mb-4 flex flex-wrap items-center gap-3 border px-4 py-3 text-[13px]">
                In Recently deleted since {fmtDate(note.deletedAt, { year: "always" })}. It is removed after 30 days.
                <button
                  type="button"
                  className="tb text-text gap-1.5 text-[12px]"
                  onClick={async () => {
                    await notesApi.restore(initial.id);
                    const { note: n } = await notesApi.get(initial.id);
                    applyServer(n);
                  }}
                >
                  <RotateCcw size={13} /> Restore
                </button>
              </div>
            )}
            {!compact && (
              <MetaLine
                note={note}
                folders={folders}
                readOnly={readOnly}
                editedText={editedText}
                statusText={statusText}
                onTags={(tags) => patchMeta({ tags })}
                onFolder={(folder) => patchMeta({ folder })}
              />
            )}
            {!compact && (
              <textarea
                value={title}
                rows={1}
                readOnly={readOnly || note.isQuick}
                placeholder="Title"
                aria-label="Title"
                onChange={(e) => {
                  setTitle(e.target.value.replace(/\n/g, ""));
                  schedule();
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    if (!editor) return;
                    editor.commands.setTextSelection(1);
                    editor.view.focus();
                  }
                }}
                className="font-display placeholder:text-faint mt-3 mb-4 field-sizing-content w-full resize-none border-0 bg-transparent p-0 text-[32px] leading-[1.15] font-medium tracking-[-0.03em] outline-none"
              />
            )}
            <div className={cn("note-editor", compact && "compact")}>
              <EditorContent editor={editor} />
            </div>
          </div>
        </div>
        {panel === "history" && !compact && (
          <HistoryPanel
            noteId={initial.id}
            stamp={note.updatedAt}
            onClose={() => setPanel(null)}
            onRestored={async () => {
              dirty.current = false;
              known.current = "";
              if (note.locked) await lockNow();
              await refresh();
            }}
          />
        )}
      </div>
    </div>
  );
}

/* ---------- meta line: date and folder as text, tag and folder pickers as small buttons ---------- */

const metaBtn =
  "border-border text-muted hover:text-text hover:border-border-strong hover:bg-card-hover rounded-inner inline-flex h-7 cursor-pointer items-center gap-1 border bg-transparent px-2.5 text-[12px] font-medium transition-colors duration-150";

function MetaLine({
  note,
  folders,
  readOnly,
  editedText,
  statusText,
  onTags,
  onFolder,
}: {
  note: NoteFull;
  folders: string[];
  readOnly: boolean;
  editedText: string | null;
  statusText: string | null;
  onTags: (t: string[]) => void;
  onFolder: (f: string | null) => void;
}) {
  const fmt = useFormatDate();
  const [adding, setAdding] = useState(false);
  const [tag, setTag] = useState("");
  const [folderMenu, setFolderMenu] = useState(false);
  const [newFolder, setNewFolder] = useState<string | null>(null);
  const menuRef = useRef<HTMLSpanElement>(null);
  const allFolders = [...new Set([...folders, ...(note.folder ? [note.folder] : [])])].sort();

  useEffect(() => {
    if (!folderMenu) return;
    const h = (e: MouseEvent) => menuRef.current && !menuRef.current.contains(e.target as Node) && setFolderMenu(false);
    const k = (e: KeyboardEvent) => e.key === "Escape" && setFolderMenu(false);
    document.addEventListener("mousedown", h);
    document.addEventListener("keydown", k);
    return () => {
      document.removeEventListener("mousedown", h);
      document.removeEventListener("keydown", k);
    };
  }, [folderMenu]);

  const addTag = () => {
    const t = tag.trim().replace(/^#/, "");
    if (t && !note.tags.includes(t.toLowerCase())) onTags([...note.tags, t]);
    setTag("");
    setAdding(false);
  };

  return (
    <div className="note-meta flex flex-wrap items-center gap-x-2 gap-y-1.5 text-[13px]">
      <span className="text-muted">
        <time dateTime={note.createdAt} className="num" title="Created">
          {fmt(note.createdAt, { time: true })}
        </time>
        {note.folder && <>, {note.folder}</>}
      </span>
      {note.tags.map((t) => (
        <span key={t} className="bg-chip border-border text-text-soft rounded-chip inline-flex h-7 items-center gap-0.5 border pr-1 pl-2 text-[12px] font-medium">
          #{t}
          {!readOnly && (
            <button
              type="button"
              aria-label={`Remove tag ${t}`}
              title={`Remove #${t}`}
              className="text-faint hover:text-text rounded-chip inline-flex cursor-pointer border-0 bg-transparent p-1 transition-colors duration-150"
              onClick={() => onTags(note.tags.filter((x) => x !== t))}
            >
              <X size={11} />
            </button>
          )}
        </span>
      ))}
      {!readOnly && (
        <span className="note-noprint flex items-center gap-1.5">
          {adding ? (
            <input
              autoFocus
              value={tag}
              onChange={(e) => setTag(e.target.value)}
              onBlur={addTag}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  addTag();
                }
                if (e.key === "Escape") {
                  setTag("");
                  setAdding(false);
                }
              }}
              placeholder="Tag name"
              aria-label="New tag"
              className="bg-inner border-border-strong text-text placeholder:text-faint rounded-inner h-7 w-28 border px-2.5 text-[12px]"
            />
          ) : (
            <button type="button" className={metaBtn} onClick={() => setAdding(true)}>
              <Plus size={12} aria-hidden="true" /> Tag
            </button>
          )}
          {!note.isQuick && (
            <span ref={menuRef} className="relative">
              {newFolder !== null ? (
                <input
                  autoFocus
                  value={newFolder}
                  onChange={(e) => setNewFolder(e.target.value)}
                  onBlur={() => setNewFolder(null)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && newFolder.trim()) {
                      onFolder(newFolder.trim());
                      setNewFolder(null);
                    }
                    if (e.key === "Escape") setNewFolder(null);
                  }}
                  placeholder="Folder name"
                  aria-label="New folder"
                  className="bg-inner border-border-strong text-text placeholder:text-faint rounded-inner h-7 w-32 border px-2.5 text-[12px]"
                />
              ) : (
                <button
                  type="button"
                  className={metaBtn}
                  aria-haspopup="menu"
                  aria-expanded={folderMenu}
                  onClick={() => setFolderMenu((o) => !o)}
                >
                  <Folder size={12} aria-hidden="true" /> {note.folder ? "Move" : "Folder"}
                  <ChevronDown size={12} aria-hidden="true" />
                </button>
              )}
              {folderMenu && (
                <div role="menu" aria-label="Folder" className="notes-menu absolute! top-full left-0 mt-1 min-w-[200px]!">
                  {[null, ...allFolders].map((f) => (
                    <button
                      key={f ?? ""}
                      type="button"
                      role="menuitemradio"
                      aria-checked={(note.folder ?? null) === f}
                      className="notes-menu-item"
                      onClick={() => {
                        setFolderMenu(false);
                        if ((note.folder ?? null) !== f) onFolder(f);
                      }}
                    >
                      <span className="flex w-4 justify-center">{(note.folder ?? null) === f && <Check size={13} />}</span>
                      <span className="min-w-0 flex-1 truncate">{f ?? "No folder"}</span>
                    </button>
                  ))}
                  <button
                    type="button"
                    role="menuitem"
                    className="notes-menu-item border-line mt-1 border-t"
                    onClick={() => {
                      setFolderMenu(false);
                      setNewFolder("");
                    }}
                  >
                    <span className="flex w-4 justify-center">
                      <Plus size={13} />
                    </span>
                    New folder…
                  </button>
                </div>
              )}
            </span>
          )}
        </span>
      )}
      {(statusText ?? editedText) && (
        <span aria-live="polite" className="note-noprint text-faint ml-auto text-[12px]">
          {statusText ?? editedText}
        </span>
      )}
    </div>
  );
}

/* ---------- lock ---------- */

function LockScreen({ title, onUnlock, compact }: { title: string; onUnlock: (p: string) => Promise<string | null>; compact?: boolean }) {
  const [pass, setPass] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div className={cn("flex flex-1 flex-col items-center justify-center gap-4 text-center", compact ? "py-6" : "py-20")}>
      <Lock size={22} className="text-muted" />
      <div className="flex flex-col gap-1">
        <span className="text-[17px] font-medium">{title}</span>
        <span className="text-muted text-[13px]">This note is locked. Its content is encrypted in your browser.</span>
      </div>
      <form
        className="flex items-center gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setErr(await onUnlock(pass));
          setBusy(false);
        }}
      >
        <input
          type="password"
          autoComplete="off"
          value={pass}
          onChange={(e) => setPass(e.target.value)}
          placeholder="Passphrase"
          aria-label="Passphrase"
          className="bg-inner border-border text-text placeholder:text-faint hover:border-border-strong rounded-inner h-9 border px-3 text-[13px] transition-colors duration-150"
        />
        <PillButton type="submit" disabled={!pass || busy} aria-busy={busy || undefined}>
          {busy ? "Unlocking…" : "Unlock"}
        </PillButton>
      </form>
      {err && <span className="text-bad text-[13px]">{err}</span>}
    </div>
  );
}

function LockPanel({
  locked,
  onLock,
  onLockNow,
  onRemove,
  onClose,
}: {
  locked: boolean;
  onLock: (p: string) => Promise<void>;
  onLockNow: () => Promise<void>;
  onRemove: () => Promise<void>;
  onClose: () => void;
}) {
  const [a, setA] = useState("");
  const [b, setB] = useState("");
  const [busy, setBusy] = useState(false);
  const mismatch = b.length > 0 && a !== b;
  return (
    <div className="note-noprint border-border bg-inner flex items-start gap-3 border-b px-4 py-3 text-[13px]">
      {locked ? (
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-3">
          <span className="text-muted">Locked with a passphrase. Unlocked in this tab only.</span>
          <button type="button" className="tb text-text gap-1.5 text-[12px]" onClick={() => void onLockNow()}>
            <Lock size={13} /> Lock now
          </button>
          <button type="button" className="tb text-bad! text-[12px]" onClick={() => void onRemove()}>
            Remove lock
          </button>
        </div>
      ) : (
        <form
          className="flex min-w-0 flex-1 flex-wrap items-center gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!a || a !== b) return;
            setBusy(true);
            await onLock(a);
            setBusy(false);
          }}
        >
          {/* QA NOTES-3: only the text is encrypted; say what isn't. */}
          <p className="text-muted m-0 basis-full">
            Lock with a passphrase. It can&apos;t be recovered if you forget it. The title and attached files are not
            encrypted.
          </p>
          <input
            type="password"
            autoComplete="new-password"
            value={a}
            onChange={(e) => setA(e.target.value)}
            placeholder="Passphrase"
            aria-label="Passphrase"
            className="bg-inner border-border text-text placeholder:text-faint hover:border-border-strong rounded-inner h-9 border px-3 text-[13px] transition-colors duration-150"
          />
          <input
            type="password"
            autoComplete="new-password"
            value={b}
            onChange={(e) => setB(e.target.value)}
            placeholder="Repeat"
            aria-label="Repeat passphrase"
            className={cn("bg-inner text-text placeholder:text-faint hover:border-border-strong rounded-inner h-9 border px-3 text-[13px] transition-colors duration-150", mismatch ? "border-bad" : "border-border")}
          />
          <PillButton type="submit" disabled={!a || a !== b || busy} aria-busy={busy || undefined}>
            {busy ? "Locking…" : "Lock note"}
          </PillButton>
        </form>
      )}
      <button type="button" className="tb shrink-0" aria-label="Close" onClick={onClose}>
        <X size={14} />
      </button>
    </div>
  );
}

/* ---------- history ---------- */

function HistoryPanel({ noteId, stamp, onClose, onRestored }: { noteId: number; stamp: string; onClose: () => void; onRestored: () => Promise<void> }) {
  const fmt = useFormatDate();
  const [versions, setVersions] = useState<VersionSummary[] | null>(null);
  const [busy, setBusy] = useState<number | null>(null);
  useEffect(() => {
    let live = true;
    notesApi.versions(noteId).then((r) => live && setVersions(r.versions));
    return () => {
      live = false;
    };
  }, [noteId, stamp]);
  return (
    <aside aria-label="Version history" className="note-noprint border-border flex w-[280px] shrink-0 flex-col border-l">
      <div className="flex items-center justify-between px-4 py-3">
        <span className="text-text text-[14px] font-medium" title="The last 30 versions are kept">Version history</span>
        <button type="button" className="tb" aria-label="Close history" onClick={onClose}>
          <X size={14} />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3" style={{ scrollbarWidth: "thin" }}>
        {!versions && <div className="text-muted px-2 text-[13px]">Loading…</div>}
        {versions?.map((v, i) => (
          <div key={v.id} className="hover:bg-card-hover rounded-inner flex flex-col gap-1 px-2.5 py-2 transition-colors duration-150">
            <div className="flex items-center justify-between gap-2">
              <time dateTime={v.createdAt} className="num font-mono text-[12px]">
                {fmt(v.createdAt, { time: true })}
              </time>
              {i === 0 ? (
                <span className="text-faint text-[12px]">Current</span>
              ) : (
                <button
                  type="button"
                  className="tb text-[12px]"
                  disabled={busy !== null}
                  onClick={async () => {
                    setBusy(v.id);
                    await notesApi.restoreVersion(noteId, v.id);
                    await onRestored();
                    setBusy(null);
                  }}
                >
                  {busy === v.id ? "Restoring…" : "Restore"}
                </button>
              )}
            </div>
            <span className={cn("text-[12px]", v.createdBy === "claude_mcp" ? "text-blue" : "text-faint")}>
              Edited by {actorLabel(v.createdBy).replace(/^You$/, "you")}
            </span>
            <span className="text-muted line-clamp-2 text-[12px]">{v.snippet || "Empty"}</span>
          </div>
        ))}
      </div>
    </aside>
  );
}
