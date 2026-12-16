"use client";
import { useEffect, useRef, useState } from "react";
import { useEditorState, type Editor } from "@tiptap/react";
import {
  Bold,
  ChevronDown,
  Code,
  Hash,
  Highlighter,
  ImagePlus,
  IndentDecrease,
  IndentIncrease,
  Italic,
  Link2,
  List,
  ListChecks,
  ListOrdered,
  Minus,
  PenLine,
  Redo2,
  Strikethrough,
  Table2,
  Underline,
  Undo2,
  Workflow,
  AtSign,
  ArrowDownNarrowWide,
  MoreHorizontal,
} from "lucide-react";
import { HIGHLIGHT_COLORS, kindFromGroup, searchItems } from "./extensions";
import { cn } from "@/lib/cn";

const STYLES = [
  { id: "title", label: "Title", cls: "font-display text-[20px] font-medium tracking-[-0.02em]" },
  { id: "heading", label: "Heading", cls: "text-[16px] font-medium" },
  { id: "subheading", label: "Subheading", cls: "text-[15px] font-medium" },
  { id: "body", label: "Body", cls: "text-[14px]" },
  { id: "mono", label: "Monostyled", cls: "font-mono text-[13px]" },
] as const;

function Popover({
  open,
  onClose,
  children,
  className,
  role,
  label,
}: {
  open: boolean;
  onClose: () => void;
  children: React.ReactNode;
  className?: string;
  role?: string;
  label?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("mousedown", h);
    document.addEventListener("keydown", k);
    return () => {
      document.removeEventListener("mousedown", h);
      document.removeEventListener("keydown", k);
    };
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div
      ref={ref}
      role={role}
      aria-label={label}
      className={cn("notes-menu absolute! top-full left-0 mt-1", className)}
      onKeyDown={(e) => {
        // Arrow keys move between the entries of an open menu.
        if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
        const items = [...(ref.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? [])];
        if (!items.length) return;
        e.preventDefault();
        const i = items.indexOf(document.activeElement as HTMLButtonElement);
        items[(i + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length]?.focus();
      }}
    >
      {children}
    </div>
  );
}

export type MenuAction = {
  key: string;
  label: string;
  icon?: React.ReactNode;
  onSelect: () => void;
  pressed?: boolean;
  disabled?: boolean;
  danger?: boolean;
};

function Btn({
  label,
  active,
  onClick,
  children,
  disabled,
}: {
  label: string;
  active?: boolean;
  onClick: () => void;
  children: React.ReactNode;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      className="tb"
      title={label}
      aria-label={label}
      aria-pressed={active ?? undefined}
      disabled={disabled}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

const Sep = () => <span className="bg-line mx-1 h-4 w-px shrink-0" aria-hidden="true" />;

/* Widths used to decide what fits in one row (see .tb in notes.css: 30 px buttons, 2 px gap). */
const BTN_W = 32;
const SEP_W = 11;

type Item = {
  key: string;
  label: string;
  icon: React.ReactNode;
  group: "Text" | "Lists" | "Insert" | "History";
  /** Lower stays in the row longer when space runs out. */
  prio: number;
  run: () => void;
  active?: boolean;
  disabled?: boolean;
  /** Has its own popover (highlight colours, link search): only shown in the row. */
  popover?: "highlight" | "link";
};

/**
 * Formatting toolbar: always one row (ux-rules 4.6). Whatever doesn't fit moves into the
 * `⋯` menu, together with the note actions passed in `menuActions`.
 */
export function Toolbar({
  editor,
  onPickFile,
  compact,
  menuActions = [],
  trailing,
}: {
  editor: Editor;
  onPickFile: () => void;
  compact?: boolean;
  /** Note actions (lock, history, export, delete) listed at the end of the ⋯ menu. */
  menuActions?: MenuAction[];
  /** Buttons that always stay visible at the right end (e.g. Pin). */
  trailing?: React.ReactNode;
}) {
  const s = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      style: e.isActive("heading", { level: 1 })
        ? "title"
        : e.isActive("heading", { level: 2 })
          ? "heading"
          : e.isActive("heading", { level: 3 })
            ? "subheading"
            : e.isActive("codeBlock")
              ? "mono"
              : "body",
      bold: e.isActive("bold"),
      italic: e.isActive("italic"),
      underline: e.isActive("underline"),
      strike: e.isActive("strike"),
      highlight: e.isActive("highlight"),
      link: e.isActive("link"),
      task: e.isActive("taskList"),
      bullet: e.isActive("bulletList"),
      ordered: e.isActive("orderedList"),
      dashed: e.isActive("dashedList"),
      table: e.isActive("table"),
      canUndo: e.can().undo(),
      canRedo: e.can().redo(),
      inList: e.isActive("listItem") || e.isActive("taskItem"),
    }),
  });
  const [menu, setMenu] = useState<null | "style" | "highlight" | "link" | "more">(null);
  const close = () => setMenu(null);
  const c = () => editor.chain().focus();
  const itemType = editor.isActive("taskItem") ? "taskItem" : "listItem";
  const rowRef = useRef<HTMLDivElement>(null);
  const fixedRef = useRef<HTMLDivElement>(null);
  const styleRef = useRef<HTMLSpanElement>(null);
  const [room, setRoom] = useState(Infinity);

  // Measure the free width for the icon buttons whenever the editor card resizes.
  useEffect(() => {
    const row = rowRef.current;
    if (!row) return;
    const measure = () => {
      const fixed = (fixedRef.current?.offsetWidth ?? 0) + (styleRef.current?.offsetWidth ?? 0);
      setRoom(row.clientWidth - fixed - 24 /* row padding */ - 4 /* gaps */);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(row);
    if (fixedRef.current) ro.observe(fixedRef.current);
    return () => ro.disconnect();
  }, []);

  const setStyle = (id: string) => {
    if (id === "title") c().setHeading({ level: 1 }).run();
    else if (id === "heading") c().setHeading({ level: 2 }).run();
    else if (id === "subheading") c().setHeading({ level: 3 }).run();
    else if (id === "mono") c().setCodeBlock().run();
    else c().setParagraph().run();
    close();
  };

  const all: Item[] = [
    { key: "bold", label: "Bold (Cmd+B)", icon: <Bold size={15} />, group: "Text", prio: 1, active: s.bold, run: () => c().toggleBold().run() },
    { key: "italic", label: "Italic (Cmd+I)", icon: <Italic size={15} />, group: "Text", prio: 1, active: s.italic, run: () => c().toggleItalic().run() },
    { key: "underline", label: "Underline (Cmd+U)", icon: <Underline size={15} />, group: "Text", prio: 3, active: s.underline, run: () => c().toggleUnderline().run() },
    { key: "strike", label: "Strikethrough", icon: <Strikethrough size={15} />, group: "Text", prio: 3, active: s.strike, run: () => c().toggleStrike().run() },
    { key: "highlight", label: "Highlight", icon: <Highlighter size={15} />, group: "Text", prio: 2, active: s.highlight, popover: "highlight", run: () => c().setHighlight({ color: HIGHLIGHT_COLORS[0].name }).run() },
    { key: "link", label: "Link to web, task, mail, event or book", icon: <Link2 size={15} />, group: "Text", prio: 2, active: s.link, popover: "link", run: () => c().insertContent(" @").run() },
    { key: "task", label: "Checklist", icon: <ListChecks size={16} />, group: "Lists", prio: 1, active: s.task, run: () => c().toggleTaskList().run() },
    { key: "bullet", label: "Bulleted list", icon: <List size={16} />, group: "Lists", prio: 1, active: s.bullet, run: () => c().toggleBulletList().run() },
    { key: "dashed", label: "Dashed list", icon: <Minus size={16} />, group: "Lists", prio: 4, active: s.dashed, run: () => c().toggleDashedList().run() },
    { key: "ordered", label: "Numbered list", icon: <ListOrdered size={16} />, group: "Lists", prio: 2, active: s.ordered, run: () => c().toggleOrderedList().run() },
    { key: "indent", label: "Indent (Tab)", icon: <IndentIncrease size={15} />, group: "Lists", prio: 5, disabled: !s.inList, run: () => c().sinkListItem(itemType).run() },
    { key: "outdent", label: "Outdent (Shift+Tab)", icon: <IndentDecrease size={15} />, group: "Lists", prio: 5, disabled: !s.inList, run: () => c().liftListItem(itemType).run() },
    { key: "checked", label: "Move checked items to the bottom", icon: <ArrowDownNarrowWide size={15} />, group: "Lists", prio: 6, run: () => c().moveCheckedToBottom().run() },
    { key: "table", label: "Table", icon: <Table2 size={15} />, group: "Insert", prio: 2, active: s.table, run: () => c().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run() },
    { key: "diagram", label: "Diagram", icon: <Workflow size={15} />, group: "Insert", prio: 3, run: () => c().insertDiagram().run() },
    { key: "sketch", label: "Sketch", icon: <PenLine size={15} />, group: "Insert", prio: 3, run: () => c().insertSketch().run() },
    { key: "file", label: "Image or file", icon: <ImagePlus size={15} />, group: "Insert", prio: 2, run: onPickFile },
    { key: "code", label: "Monostyled", icon: <Code size={15} />, group: "Insert", prio: 6, active: s.style === "mono", run: () => c().toggleCodeBlock().run() },
    { key: "mention", label: "Link to task, project, mail, event or book (@)", icon: <AtSign size={15} />, group: "Insert", prio: 6, run: () => c().insertContent(" @").run() },
    { key: "tag", label: "Tag (#)", icon: <Hash size={15} />, group: "Insert", prio: 6, run: () => c().insertContent(" #").run() },
    { key: "undo", label: "Undo (Cmd+Z)", icon: <Undo2 size={15} />, group: "History", prio: 1, disabled: !s.canUndo, run: () => c().undo().run() },
    { key: "redo", label: "Redo (Cmd+Shift+Z)", icon: <Redo2 size={15} />, group: "History", prio: 1, disabled: !s.canRedo, run: () => c().redo().run() },
  ];
  // The compact editor (overview widget) keeps the row short on purpose.
  const items = compact ? all.filter((i) => i.prio <= 3) : all;

  // Drop the lowest-priority buttons until the row fits; the ⋯ button needs room once anything is hidden.
  const shown = new Set(items.map((i) => i.key));
  const widthOf = (keys: Set<string>) => {
    const vis = items.filter((i) => keys.has(i.key));
    const groups = new Set(vis.map((i) => i.group)).size;
    return vis.length * BTN_W + groups * SEP_W;
  };
  if (Number.isFinite(room)) {
    // `room` already excludes the right-hand part (Pin, ⋯), which is measured as rendered.
    // Same priority: drop from the end of the row, so Bold outlasts Italic (QA NOTES-6).
    const order = items.map((it, i) => ({ it, i })).sort((a, b) => b.it.prio - a.it.prio || b.i - a.i).map((x) => x.it);
    for (const it of order) {
      if (widthOf(shown) <= room) break;
      shown.delete(it.key);
    }
  }
  const hidden = items.filter((i) => !shown.has(i.key));
  const showMore = hidden.length > 0 || menuActions.length > 0;

  const renderItem = (it: Item) => {
    if (it.popover === "highlight")
      return (
        <span key={it.key} className="relative">
          <Btn label={it.label} active={it.active} onClick={() => setMenu(menu === "highlight" ? null : "highlight")}>
            {it.icon}
          </Btn>
          <Popover open={menu === "highlight"} onClose={close} className="flex min-w-0! items-center gap-1.5 p-2!">
            {HIGHLIGHT_COLORS.map((h) => (
              <button
                key={h.name}
                type="button"
                title={h.label}
                aria-label={`Highlight ${h.label}`}
                className="rounded-chip border-border h-6 w-6 cursor-pointer border"
                style={{ background: h.css }}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  c().setHighlight({ color: h.name }).run();
                  close();
                }}
              />
            ))}
            <button
              type="button"
              className="tb text-[12px]"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                c().unsetHighlight().run();
                close();
              }}
            >
              None
            </button>
          </Popover>
        </span>
      );
    if (it.popover === "link")
      return (
        <span key={it.key} className="relative">
          <Btn label={it.label} active={it.active} onClick={() => setMenu(menu === "link" ? null : "link")}>
            {it.icon}
          </Btn>
          {menu === "link" && <LinkMenu editor={editor} onClose={close} />}
        </span>
      );
    return (
      <Btn key={it.key} label={it.label} active={it.active} disabled={it.disabled} onClick={it.run}>
        {it.icon}
      </Btn>
    );
  };

  const groups = (["Text", "Lists", "Insert", "History"] as const).map((g) => items.filter((i) => i.group === g && shown.has(i.key))).filter((g) => g.length);
  const hiddenGroups = (["Text", "Lists", "Insert", "History"] as const)
    .map((g) => ({ g, list: hidden.filter((i) => i.group === g) }))
    .filter((x) => x.list.length);

  return (
    <div className="note-toolbar flex flex-col">
      <div ref={rowRef} role="toolbar" aria-label="Formatting" className="flex min-w-0 flex-nowrap items-center gap-0.5 px-3 py-2">
        <span ref={styleRef} className="relative shrink-0">
          <button
            type="button"
            className="tb gap-1 px-2!"
            aria-haspopup="menu"
            aria-expanded={menu === "style"}
            title="Text style"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setMenu(menu === "style" ? null : "style")}
          >
            <span className="text-[13px]">{STYLES.find((x) => x.id === s.style)?.label ?? "Body"}</span>
            <ChevronDown size={12} aria-hidden="true" />
          </button>
          <Popover open={menu === "style"} onClose={close} className="min-w-[200px]">
            {STYLES.map((st) => (
              <button
                key={st.id}
                type="button"
                role="menuitemradio"
                className="notes-menu-item"
                aria-checked={s.style === st.id}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setStyle(st.id)}
              >
                <span className={st.cls}>{st.label}</span>
              </button>
            ))}
          </Popover>
        </span>
        {groups.map((g) => (
          <span key={g[0].group} className="flex shrink-0 items-center gap-0.5">
            <Sep />
            {g.map(renderItem)}
          </span>
        ))}
        <div ref={fixedRef} className="ml-auto flex shrink-0 items-center gap-0.5 pl-1">
          {trailing}
          {showMore && (
            <span className="relative">
              <button
                type="button"
                className="tb"
                title="More"
                aria-label="More formatting and note actions"
                aria-haspopup="menu"
                aria-expanded={menu === "more"}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setMenu(menu === "more" ? null : "more")}
              >
                <MoreHorizontal size={16} />
              </button>
              <Popover open={menu === "more"} onClose={close} className="right-0 left-auto! min-w-[230px]" role="menu" label="More">
                {hiddenGroups.map(({ g, list }) => (
                  <div key={g} role="group" aria-label={g}>
                    <div className="text-faint px-2.5 pt-1.5 pb-1 text-[12px]">{g}</div>
                    {list.map((it) => (
                      <button
                        key={it.key}
                        type="button"
                        role={it.active !== undefined ? "menuitemcheckbox" : "menuitem"}
                        disabled={it.disabled}
                        aria-checked={it.active}
                        className="notes-menu-item disabled:cursor-not-allowed disabled:opacity-50"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => {
                          it.run();
                          close();
                        }}
                      >
                        <span className="text-muted flex w-4 justify-center">{it.icon}</span>
                        <span className="min-w-0 flex-1">{it.label}</span>
                      </button>
                    ))}
                  </div>
                ))}
                {menuActions.length > 0 && (
                  <div role="group" aria-label="Note" className={cn(hiddenGroups.length > 0 && "border-line mt-1 border-t pt-1")}>
                    {hiddenGroups.length > 0 && <div className="text-faint px-2.5 pt-1.5 pb-1 text-[12px]">Note</div>}
                    {menuActions.map((a) => (
                      <button
                        key={a.key}
                        type="button"
                        role={a.pressed !== undefined ? "menuitemcheckbox" : "menuitem"}
                        disabled={a.disabled}
                        aria-checked={a.pressed}
                        className={cn("notes-menu-item disabled:cursor-not-allowed disabled:opacity-50", a.danger && "text-bad")}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => {
                          close();
                          a.onSelect();
                        }}
                      >
                        <span className={cn("flex w-4 justify-center", !a.danger && "text-muted")}>{a.icon}</span>
                        <span className="min-w-0 flex-1">{a.label}</span>
                      </button>
                    ))}
                  </div>
                )}
              </Popover>
            </span>
          )}
        </div>
      </div>
      {s.table && (
        <div role="toolbar" aria-label="Table" className="border-line flex flex-nowrap items-center gap-0.5 overflow-x-auto border-t px-3 py-1.5 text-[12px] [scrollbar-width:none]">
          <span className="lbl mr-2 shrink-0">Table</span>
          {(
            [
              ["Row above", () => c().addRowBefore().run()],
              ["Row below", () => c().addRowAfter().run()],
              ["Column left", () => c().addColumnBefore().run()],
              ["Column right", () => c().addColumnAfter().run()],
              ["Delete row", () => c().deleteRow().run()],
              ["Delete column", () => c().deleteColumn().run()],
              ["Header row", () => c().toggleHeaderRow().run()],
              ["Delete table", () => c().deleteTable().run()],
            ] as const
          ).map(([label, run]) => (
            <button key={label} type="button" className="tb shrink-0 text-[12px] whitespace-nowrap" onMouseDown={(e) => e.preventDefault()} onClick={run}>
              {label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function LinkMenu({ editor, onClose }: { editor: Editor; onClose: () => void }) {
  const [q, setQ] = useState(() => (editor.getAttributes("link").href as string | undefined) ?? "");
  const [hits, setHits] = useState<{ id: string; title: string; href: string; group: string }[]>([]);
  const ref = useRef<HTMLDivElement>(null);
  const isUrl = /^(https?:\/\/|mailto:|www\.)/i.test(q.trim()) || /^[\w-]+\.[a-z]{2,}(\/|$)/i.test(q.trim());

  useEffect(() => {
    const h = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && onClose();
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, [onClose]);

  useEffect(() => {
    if (isUrl || q.trim().length < 2) return;
    const t = setTimeout(() => searchItems(q).then(setHits), 180);
    return () => clearTimeout(t);
  }, [q, isUrl]);

  const applyUrl = () => {
    const v = q.trim();
    if (!v) editor.chain().focus().extendMarkRange("link").unsetLink().run();
    else editor.chain().focus().extendMarkRange("link").setLink({ href: /^[a-z]+:/i.test(v) ? v : `https://${v}` }).run();
    onClose();
  };

  return (
    <div ref={ref} className="notes-menu absolute! top-full left-0 mt-1 w-[300px]">
      <input
        autoFocus
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            if (isUrl || !hits[0]) applyUrl();
            else {
              editor.chain().focus().insertItemLink({ href: hits[0].href, label: hits[0].title, kind: kindFromGroup(hits[0].group, hits[0].href) }).run();
              onClose();
            }
          }
          if (e.key === "Escape") onClose();
        }}
        placeholder="Paste a URL or search tasks, mail, events…"
        aria-label="Link"
        className="bg-inner border-border text-text placeholder:text-faint rounded-inner mb-1 h-8 w-full border px-2.5 text-[13px]"
      />
      {isUrl ? (
        <button type="button" className="notes-menu-item" onClick={applyUrl}>
          Link to {q.trim()}
        </button>
      ) : (
        hits.map((h) => (
          <button
            key={h.id + h.href}
            type="button"
            className="notes-menu-item"
            onClick={() => {
              editor.chain().focus().insertItemLink({ href: h.href, label: h.title, kind: kindFromGroup(h.group, h.href) }).run();
              onClose();
            }}
          >
            <span className="min-w-0 flex-1 truncate">{h.title}</span>
            <span className="text-faint text-[12px]">{h.group}</span>
          </button>
        ))
      )}
      {!isUrl && q.trim().length >= 2 && !hits.length && <div className="text-muted px-2.5 py-1.5">No matches</div>}
      {editor.isActive("link") && (
        <button
          type="button"
          className="notes-menu-item text-bad"
          onClick={() => {
            editor.chain().focus().extendMarkRange("link").unsetLink().run();
            onClose();
          }}
        >
          Remove link
        </button>
      )}
    </div>
  );
}
