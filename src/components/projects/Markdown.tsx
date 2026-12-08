"use client";
// Task / milestone description (VITA-99): rendered markdown, click or Enter to edit.
// Raw HTML in the text is escaped and only http(s), mailto and relative links are kept.
import { useMemo, useState } from "react";
import { Marked } from "marked";
import { cn } from "@/lib/cn";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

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
  },
});

export function renderMarkdown(text: string): string {
  return md.parse(text, { async: false }) as string;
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
          if (e.key === "Escape") {
            e.stopPropagation();
            setEditing(false);
          }
        }}
        className={cn(className, "resize-y leading-normal")}
      />
    );

  return (
    <div
      role="button"
      tabIndex={0}
      aria-label="Edit description"
      onClick={(e) => {
        if ((e.target as HTMLElement).closest("a")) return;
        setEditing(true);
      }}
      onKeyDown={(e) => {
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
