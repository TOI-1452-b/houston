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
} from "lucide-react";
import { HIGHLIGHT_COLORS, kindFromGroup, searchItems } from "./extensions";
import { cn } from "@/lib/cn";

const STYLES = [
  { id: "title", label: "Title", cls: "font-display text-[20px] font-light" },
  { id: "heading", label: "Heading", cls: "text-[16px] font-medium" },
  { id: "subheading", label: "Subheading", cls: "text-[14px] font-semibold" },
  { id: "body", label: "Body", cls: "text-[14px]" },
  { id: "mono", label: "Monostyled", cls: "font-mono text-[13px]" },
] as const;

function Popover({ open, onClose, children, className }: { open: boolean; onClose: () => void; children: React.ReactNode; className?: string }) {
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
    <div ref={ref} className={cn("notes-menu absolute! top-full left-0 mt-1", className)}>
      {children}
    </div>
  );
}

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

export function Toolbar({ editor, onPickFile, compact }: { editor: Editor; onPickFile: () => void; compact?: boolean }) {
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
  const [menu, setMenu] = useState<null | "style" | "highlight" | "link">(null);
  const close = () => setMenu(null);
  const c = () => editor.chain().focus();
  const itemType = editor.isActive("taskItem") ? "taskItem" : "listItem";

  const setStyle = (id: string) => {
    if (id === "title") c().setHeading({ level: 1 }).run();
    else if (id === "heading") c().setHeading({ level: 2 }).run();
    else if (id === "subheading") c().setHeading({ level: 3 }).run();
    else if (id === "mono") c().setCodeBlock().run();
    else c().setParagraph().run();
    close();
  };

  return (
    <div className="note-toolbar flex flex-col">
      <div role="toolbar" aria-label="Formatting" className="flex flex-wrap items-center gap-0.5 px-3 py-2">
        <span className="relative">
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
            <ChevronDown size={12} />
          </button>
          <Popover open={menu === "style"} onClose={close} className="min-w-[200px]">
            {STYLES.map((st) => (
              <button
                key={st.id}
                type="button"
                role="option"
                className="notes-menu-item"
                aria-selected={s.style === st.id}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setStyle(st.id)}
              >
                <span className={st.cls}>{st.label}</span>
              </button>
            ))}
          </Popover>
        </span>
        <Sep />
        <Btn label="Bold (Cmd+B)" active={s.bold} onClick={() => c().toggleBold().run()}>
          <Bold size={15} />
        </Btn>
        <Btn label="Italic (Cmd+I)" active={s.italic} onClick={() => c().toggleItalic().run()}>
          <Italic size={15} />
        </Btn>
        <Btn label="Underline (Cmd+U)" active={s.underline} onClick={() => c().toggleUnderline().run()}>
          <Underline size={15} />
        </Btn>
        <Btn label="Strikethrough" active={s.strike} onClick={() => c().toggleStrike().run()}>
          <Strikethrough size={15} />
        </Btn>
        <span className="relative">
          <Btn label="Highlight" active={s.highlight} onClick={() => setMenu(menu === "highlight" ? null : "highlight")}>
            <Highlighter size={15} />
          </Btn>
          <Popover open={menu === "highlight"} onClose={close} className="flex min-w-0! items-center gap-1.5 p-2!">
            {HIGHLIGHT_COLORS.map((h) => (
              <button
                key={h.name}
                type="button"
                title={h.label}
                aria-label={`Highlight ${h.label}`}
                className="h-6 w-6 cursor-pointer rounded-full border-0"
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
        <span className="relative">
          <Btn label="Link to web, task, mail, event or book" active={s.link} onClick={() => setMenu(menu === "link" ? null : "link")}>
            <Link2 size={15} />
          </Btn>
          {menu === "link" && <LinkMenu editor={editor} onClose={close} />}
        </span>
        <Sep />
        <Btn label="Checklist" active={s.task} onClick={() => c().toggleTaskList().run()}>
          <ListChecks size={16} />
        </Btn>
        <Btn label="Bulleted list" active={s.bullet} onClick={() => c().toggleBulletList().run()}>
          <List size={16} />
        </Btn>
        <Btn label="Dashed list" active={s.dashed} onClick={() => c().toggleDashedList().run()}>
          <Minus size={16} />
        </Btn>
        <Btn label="Numbered list" active={s.ordered} onClick={() => c().toggleOrderedList().run()}>
          <ListOrdered size={16} />
        </Btn>
        {!compact && (
          <>
            <Btn label="Indent (Tab)" disabled={!s.inList} onClick={() => c().sinkListItem(itemType).run()}>
              <IndentIncrease size={15} />
            </Btn>
            <Btn label="Outdent (Shift+Tab)" disabled={!s.inList} onClick={() => c().liftListItem(itemType).run()}>
              <IndentDecrease size={15} />
            </Btn>
            <Btn label="Move checked items to the bottom" onClick={() => c().moveCheckedToBottom().run()}>
              <ArrowDownNarrowWide size={15} />
            </Btn>
          </>
        )}
        <Sep />
        <Btn label="Table" active={s.table} onClick={() => c().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()}>
          <Table2 size={15} />
        </Btn>
        <Btn label="Diagram" onClick={() => c().insertDiagram().run()}>
          <Workflow size={15} />
        </Btn>
        <Btn label="Sketch" onClick={() => c().insertSketch().run()}>
          <PenLine size={15} />
        </Btn>
        <Btn label="Image or file" onClick={onPickFile}>
          <ImagePlus size={15} />
        </Btn>
        {!compact && (
          <>
            <Btn label="Monostyled" active={s.style === "mono"} onClick={() => c().toggleCodeBlock().run()}>
              <Code size={15} />
            </Btn>
            <Btn label="Link to task, project, mail, event or book (@)" onClick={() => c().insertContent(" @").run()}>
              <AtSign size={15} />
            </Btn>
            <Btn label="Tag (#)" onClick={() => c().insertContent(" #").run()}>
              <Hash size={15} />
            </Btn>
          </>
        )}
        <Sep />
        <Btn label="Undo (Cmd+Z)" disabled={!s.canUndo} onClick={() => c().undo().run()}>
          <Undo2 size={15} />
        </Btn>
        <Btn label="Redo (Cmd+Shift+Z)" disabled={!s.canRedo} onClick={() => c().redo().run()}>
          <Redo2 size={15} />
        </Btn>
      </div>
      {s.table && (
        <div role="toolbar" aria-label="Table" className="border-line flex flex-wrap items-center gap-0.5 border-t px-3 py-1.5 text-[12px]">
          <span className="lbl mr-2">Table</span>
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
            <button key={label} type="button" className="tb text-[12px]" onMouseDown={(e) => e.preventDefault()} onClick={run}>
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
        className="bg-ground border-line text-text mb-1 w-full rounded-lg border px-2.5 py-1.5 text-[13px] outline-none"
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
            <span className="text-faint font-mono text-[10px]">{h.group}</span>
          </button>
        ))
      )}
      {!isUrl && q.trim().length >= 2 && !hits.length && <div className="text-muted px-2.5 py-1.5">No matches</div>}
      {editor.isActive("link") && (
        <button
          type="button"
          className="notes-menu-item text-accent"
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
