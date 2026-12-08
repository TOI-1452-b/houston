"use client";
import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { parseQuickAdd, quickAdd, type QuickParse } from "@/app/(app)/reminders/actions";

/**
 * Header quick-add (VITA-136): natural language, parsed result shows as a chip
 * ("Mon 09:00 · weekly") before saving. Local parser first, AI only if unclear.
 */
export function QuickAdd({ autoFocus }: { autoFocus?: boolean }) {
  const [text, setText] = useState("");
  const [parsed, setParsed] = useState<QuickParse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  const seq = useRef(0);

  useEffect(() => {
    if (!text.trim()) return;
    const n = ++seq.current;
    const t = setTimeout(async () => {
      const p = await parseQuickAdd(text);
      if (n === seq.current) setParsed(p);
    }, 300);
    return () => clearTimeout(t);
  }, [text]);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!text.trim()) return;
    start(async () => {
      const r = await quickAdd(text);
      if (r.ok && r.data) {
        setText("");
        setParsed(null);
        setError(null);
        router.push(`/reminders/${r.data.id}`, { scroll: false });
        router.refresh();
      } else if (!r.ok) setError(r.error);
    });
  };

  const chip = text.trim() ? (parsed ? parsed.chip : "no time found") : null;

  return (
    <form onSubmit={submit} className="flex w-[min(520px,calc(100vw-210px))] min-w-0 flex-col gap-1 sm:w-[min(520px,calc(100vw-260px))]">
      <label className="bg-card border-line focus-within:border-border-strong flex items-center gap-2.5 rounded-full border py-1.5 pr-1.5 pl-4">
        <span className="text-muted font-mono">+</span>
        <input
          aria-label="Quick add reminder"
          value={text}
          autoFocus={autoFocus}
          onChange={(e) => {
            setText(e.target.value);
            setError(null);
            if (!e.target.value.trim()) setParsed(null);
          }}
          placeholder="remind me every Monday at 9 to send the weekly report"
          className="text-text placeholder:text-faint min-w-0 flex-1 bg-transparent text-sm outline-none"
        />
        {chip && (
          <span
            className={`hidden shrink-0 rounded-full px-2.5 py-1 font-mono text-[11px] whitespace-nowrap sm:inline ${parsed ? "bg-chip text-text-soft" : "bg-inner text-muted"}`}
            title={parsed ? `${parsed.title}${parsed.source === "ai" ? " · parsed by Claude" : ""}` : undefined}
          >
            {chip}
          </span>
        )}
        <button
          type="submit"
          disabled={pending || !text.trim()}
          className="bg-text text-ground cursor-pointer rounded-full px-3.5 py-1.5 font-mono text-[11px] tracking-[0.1em] uppercase disabled:opacity-40"
        >
          Add
        </button>
      </label>
      {chip && (
        <span className="text-muted px-4 font-mono text-[11px] sm:hidden" aria-live="polite">
          {chip}
        </span>
      )}
      {error && (
        <span role="alert" className="text-accent px-4 text-xs">
          {error}
        </span>
      )}
    </form>
  );
}
