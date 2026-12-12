"use client";
// Task / milestone description (VITA-99): rendered markdown, click or Enter to edit.
// Raw HTML in the text is escaped and only http(s), mailto and relative links are kept.
// `- [ ]` task items render as real checkboxes; a click ticks the item in the source and saves (PROJ-5).
import { useEffect, useMemo, useRef, useState } from "react";
import { Marked } from "marked";
import { cn } from "@/lib/cn";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

// Index of the next task checkbox while one document renders (reset in renderMarkdown).
let taskIdx = 0;

const md = new Marked({
  gfm: true,
  breaks: true,
  renderer: {
    html: ({ text }) => esc(text),
    link({ href, tokens }) {
      const label = this.parser.parseInline(tokens);
      if (!/^(https?:|mailto:|\/|#)/i.test(href)) return label;
      const ext = /^https?:/i.test(href);
      return `<a href="${esc(href)}"${ext ? ' target="_blank" rel="noopener noreferrer"' : ""}>${label}</a>`;
    },
    image: ({ text }) => esc(text),
    checkbox: ({ checked }) =>
      `<input type="checkbox" data-task="${taskIdx++}"${checked ? " checked" : ""} aria-label="${checked ? "Done" : "Open"} checklist item"> `,
    listitem(item) {
      const body = this.parser.parse(item.tokens);
      return item.task ? `<li class="md-task">${body}</li>\n` : `<li>${body}</li>\n`;
    },
  },
});

export function renderMarkdown(text: string): string {
  taskIdx = 0;
  return md.parse(text, { async: false }) as string;
}

const TASK_LINE = /^(\s*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\])/;

/** Ticks/unticks the n-th task item (`- [ ]`) in the markdown source, skipping fenced code. */
export function toggleTaskItem(text: string, n: number): string {
  let i = 0;
  let fence = false;
  return text
    .split("\n")
    .map((line) => {
      if (/^\s*(```|~~~)/.test(line)) fence = !fence;
      if (fence) return line;
      const m = TASK_LINE.exec(line);
      if (!m) return line;
      if (i++ !== n) return line;
      return line.replace(TASK_LINE, (_, a: string, c: string, b: string) => `${a}${c === " " ? "x" : " "}${b}`);
    })
    .join("\n");
}

export function MarkdownField({
  value,
  onSave,
  className,
  placeholder = "Add a description (Markdown)",
}: {
  value: string;
  onSave: (next: string) => void;
  className?: string;
  placeholder?: string;
}) {
  const [editing, setEditing] = useState(false);
  const html = useMemo(() => (value.trim() ? renderMarkdown(value) : ""), [value]);
  const view = useRef<HTMLDivElement>(null);
  const refocus = useRef(false);
  // After Escape, focus goes back to the rendered text (not <body>).
  useEffect(() => {
    if (!editing && refocus.current) {
      refocus.current = false;
      view.current?.focus({ preventScroll: true });
    }
  }, [editing]);

  if (editing)
    return (
      <textarea
        autoFocus
        defaultValue={value}
        rows={5}
        placeholder="Markdown: **bold**, - lists, [links](https://…)"
        onBlur={(e) => {
          setEditing(false);
          if (e.target.value !== value) onSave(e.target.value);
        }}
        onKeyDown={(e) => {
          // Escape leaves the editor and keeps what was typed, like blur (PROJ-10).
          if (e.key === "Escape") {
            e.stopPropagation();
            refocus.current = true;
            e.currentTarget.blur();
          }
        }}
        className={cn(className, "resize-y leading-normal")}
      />
    );

  return (
    <div
      ref={view}
      role="button"
      tabIndex={0}
      aria-label="Edit description"
      onClick={(e) => {
        const el = e.target as HTMLElement;
        if (el.closest("a")) return;
        if (el instanceof HTMLInputElement && el.dataset.task) {
          onSave(toggleTaskItem(value, Number(el.dataset.task)));
          return;
        }
        setEditing(true);
      }}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          setEditing(true);
        }
      }}
      className={cn(className, "md-body min-h-[44px] cursor-text leading-normal")}
    >
      {html ? <div dangerouslySetInnerHTML={{ __html: html }} /> : <span className="text-muted">{placeholder}</span>}
    </div>
  );
}
