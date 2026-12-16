"use client";
import { useEffect, useId, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { parseQuickAdd, quickAdd, type QuickParse } from "@/app/(app)/reminders/actions";
import { CHANNEL_NAME } from "./ChannelIcon";
import { useWhenText } from "./timing-actions";

/**
 * Quick-add in the page title row (VITA-136, VITA-149): natural language. While you type, a small
 * preview under the field shows what will be saved (title, time, repeat) so you can check it
 * before pressing Enter. Local parser first, AI only if unclear.
 */
export function QuickAdd({ autoFocus }: { autoFocus?: boolean }) {
  const [text, setText] = useState("");
  // The parse and the text it belongs to, so an older answer never shows for newer text.
  const [parsed, setParsed] = useState<{ for: string; p: QuickParse | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [focused, setFocused] = useState(false);
  const [pending, start] = useTransition();
  const router = useRouter();
  const when = useWhenText();
  const seq = useRef(0);
  const previewId = useId();

  useEffect(() => {
    const t0 = text.trim();
    if (!t0) return;
    const n = ++seq.current;
    const t = setTimeout(async () => {
      const p = await parseQuickAdd(t0);
      if (n === seq.current) setParsed({ for: t0, p });
    }, 250);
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

  const t = text.trim();
  const current = parsed && parsed.for === t ? parsed : null;
  const p = current?.p ?? null;
  const repeat = p?.rrule ? p.chip.split(" · ").at(-1) : null;
  const showPreview = !!t && (focused || !!error);

  return (
    <form onSubmit={submit} className="relative flex w-[min(480px,calc(100vw-40px))] min-w-0 flex-col">
      <label
        data-field=""
        className="bg-inner border-border hover:border-border-strong rounded-inner flex items-center gap-2.5 border py-1 pr-1 pl-3 transition-colors duration-150"
      >
        <Plus size={16} className="text-muted shrink-0" aria-hidden />
        <input
          aria-label="Quick add reminder"
          aria-describedby={showPreview ? previewId : undefined}
          value={text}
          autoFocus={autoFocus}
          autoComplete="off"
          enterKeyHint="done"
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onChange={(e) => {
            setText(e.target.value);
            setError(null);
            if (!e.target.value.trim()) setParsed(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape" && text) {
              e.stopPropagation();
              setText("");
              setParsed(null);
              setError(null);
            }
          }}
          placeholder="Remind me every Monday at 9 to send the report"
          className="text-text placeholder:text-faint min-w-0 flex-1 bg-transparent text-sm outline-none"
        />
        <button
          type="submit"
          disabled={pending || !t}
          className="bg-chip text-text hover:bg-chip-hover rounded-inner h-8 shrink-0 cursor-pointer px-3.5 text-[13px] font-medium transition-[background-color,transform] duration-150 active:translate-y-px disabled:cursor-not-allowed disabled:opacity-50"
        >
          {pending ? "Adding…" : "Add"}
        </button>
      </label>
      {showPreview && (
        <div
          id={previewId}
          role="status"
          aria-live="polite"
          className="bg-card border-border-strong rounded-card shadow-overlay absolute top-full right-0 left-0 z-30 mt-2 flex flex-col gap-1 border px-4 py-3 text-[13px]"
        >
          {error ? (
            <span className="text-bad text-pretty">{error}</span>
          ) : !current ? (
            <span className="text-muted">Reading…</span>
          ) : p ? (
            <>
              <span className="text-text truncate" title={p.title}>
                {p.title}
              </span>
              <span className="text-text-soft num flex flex-wrap gap-x-2">
                <span className="font-mono">{capitalise(when(p.startAt))}</span>
                {repeat && <span className="text-muted">{repeat}</span>}
                {p.channels?.length ? (
                  <span className="text-muted">via {p.channels.map((c) => CHANNEL_NAME[c]).join(", ")}</span>
                ) : null}
                {p.source === "ai" && <span className="text-faint">understood by Claude</span>}
              </span>
              <span className="text-faint pt-1 text-[12px]">Press Enter to add, Esc to clear</span>
            </>
          ) : (
            <span className="text-muted text-pretty">
              No time found yet. Add one, for example &ldquo;tomorrow at 9&rdquo; or &ldquo;every Monday at 8&rdquo;.
            </span>
          )}
        </div>
      )}
    </form>
  );
}

const capitalise = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
