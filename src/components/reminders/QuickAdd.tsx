"use client";
import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { parseQuickAdd, quickAdd, type QuickParse } from "@/app/(app)/reminders/actions";

/**
 * Quick-add in the page title row (VITA-136, VITA-149): natural language, parsed result shows as a chip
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

  const chip = text.trim() ? (parsed ? parsed.chip : "No time found yet") : null;

  return (
    <form onSubmit={submit} className="flex w-[min(480px,calc(100vw-40px))] min-w-0 flex-col gap-1">
      <label data-field="" className="bg-card border-line focus-within:border-border-strong flex items-center gap-2.5 rounded-full border py-1.5 pr-1.5 pl-4">
        <Plus size={16} className="text-muted shrink-0" aria-hidden />
        <input
          aria-label="Quick add reminder"
          value={text}
          autoFocus={autoFocus}
          onChange={(e) => {
            setText(e.target.value);
            setError(null);
            if (!e.target.value.trim()) setParsed(null);
          }}
          placeholder="Remind me every Monday at 9 to send the report"
          className="text-text placeholder:text-faint min-w-0 flex-1 bg-transparent text-sm outline-none"
        />
        {chip && (
          <span
            className={`hidden shrink-0 rounded-full px-2.5 py-1 num text-xs whitespace-nowrap sm:inline ${parsed ? "bg-chip text-text-soft" : "bg-inner text-muted"}`}
            title={parsed ? `${parsed.title}${parsed.source === "ai" ? " (understood by Claude)" : ""}` : undefined}
          >
            {chip}
          </span>
        )}
        <button
          type="submit"
          disabled={pending || !text.trim()}
          className="bg-text text-ground hover:bg-white h-8 shrink-0 cursor-pointer rounded-full px-4 text-[13px] font-medium disabled:cursor-not-allowed disabled:opacity-40"
        >
          Add
        </button>
      </label>
      {chip && (
        <span className="text-muted num px-4 text-xs sm:hidden" aria-live="polite">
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
