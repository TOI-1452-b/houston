"use client";
import "./notes.css";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import type { ChecklistItem } from "@/server/notes/doc";
import { notesChannel, relTime, type NoteFull, type NoteSummary } from "./api";
import { NoteEditor } from "./NoteEditor";
import { TileTitle } from "@/components/ui/tile";
import { cn } from "@/lib/cn";

export type QuickState = { id: number; updatedAt: string; locked: boolean; items: ChecklistItem[] };

type Op = { action: "add"; text: string } | { action: "toggle"; index: number; checked: boolean } | { action: "edit"; index: number; text: string } | { action: "remove"; index: number };

const without = (o: Record<number, string>, k: number) => Object.fromEntries(Object.entries(o).filter(([x]) => Number(x) !== k));

const tileCls = "bg-card border-border text-text rounded-card flex h-full min-w-0 flex-col gap-3.5 border px-5 py-4";

/** Quick note on the overview (S and M). Typing saves; Enter adds a checklist line. */
export function QuickNoteTile({ initial, recent, lines = 3 }: { initial: QuickState; recent?: NoteSummary[]; lines?: number }) {
  const [state, setState] = useState(initial);
  const [text, setText] = useState("");
  const [draft, setDraft] = useState<number | null>(null);
  const [edits, setEdits] = useState<Record<number, string>>({});
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const pending = useRef(0);
  const jotTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const editTimers = useRef<Record<number, ReturnType<typeof setTimeout>>>({});
  const channel = useRef<BroadcastChannel | null>(null);
  const sourceId = useId();
  const draftRef = useRef<Promise<number | null> | null>(null);

  const send = useCallback((op: Op) => {
    pending.current++;
    const run = queue.current.then(async () => {
      try {
        const r = await fetch("/api/notes/quick", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(op) });
        if (!r.ok) return null;
        const s = (await r.json()) as QuickState;
        setState(s);
        channel.current?.postMessage({ id: s.id, updatedAt: s.updatedAt, source: sourceId });
        return s;
      } finally {
        pending.current--;
      }
    });
    queue.current = run.catch(() => null);
    return run;
  }, [sourceId]);

  const pull = useCallback(async () => {
    if (pending.current) return;
    try {
      const r = await fetch("/api/notes/quick", { cache: "no-store" });
      if (!r.ok) return;
      const s = (await r.json()) as QuickState;
      if (!pending.current) setState((cur) => (cur.updatedAt === s.updatedAt ? cur : s));
    } catch {}
  }, []);

  useEffect(() => {
    channel.current = notesChannel();
    const onMsg = (e: MessageEvent<{ id: number; source: string }>) => {
      if (e.data.id === initial.id && e.data.source !== sourceId) void pull();
    };
    channel.current?.addEventListener("message", onMsg);
    const t = setInterval(() => document.visibilityState === "visible" && void pull(), 3000);
    return () => {
      channel.current?.removeEventListener("message", onMsg);
      channel.current?.close();
      clearInterval(t);
    };
  }, [initial.id, pull, sourceId]);

  /* jot input: autosave as a draft line while typing, Enter starts the next line */
  // draftRef resolves to the index of the line being typed (added on the first autosave).
  const saveDraft = (value: string) => {
    const v = value.trim();
    if (!v) return;
    const p = draftRef.current;
    if (!p) {
      const added = send({ action: "add", text: v }).then((s) => (s ? s.items.length - 1 : null));
      draftRef.current = added;
      void added.then((i) => draftRef.current === added && setDraft(i));
    } else void p.then((i) => (i === null ? null : send({ action: "edit", index: i, text: v })));
  };

  const onJot = (v: string) => {
    setText(v);
    if (jotTimer.current) clearTimeout(jotTimer.current);
    jotTimer.current = setTimeout(() => saveDraft(v), 1000);
  };

  // Enter: finish this line (synchronously detach the draft so the next line starts fresh).
  const commitJot = () => {
    if (jotTimer.current) clearTimeout(jotTimer.current);
    const v = text.trim();
    const p = draftRef.current;
    draftRef.current = null;
    setDraft(null);
    setText("");
    if (!v) return;
    if (p) void p.then((i) => send(i === null ? { action: "add", text: v } : { action: "edit", index: i, text: v }));
    else void send({ action: "add", text: v });
  };

  const onEditLine = (index: number, v: string) => {
    setEdits((e) => ({ ...e, [index]: v }));
    clearTimeout(editTimers.current[index]);
    editTimers.current[index] = setTimeout(() => {
      if (v.trim()) void send({ action: "edit", index, text: v }).then(() => setEdits((e) => without(e, index)));
    }, 800);
  };

  const finishLine = (index: number) => {
    const v = edits[index];
    if (v === undefined) return;
    clearTimeout(editTimers.current[index]);
    void send(v.trim() ? { action: "edit", index, text: v } : { action: "remove", index }).then(() => setEdits((e) => without(e, index)));
  };

  const visible = [...state.items.filter((i) => !i.checked), ...state.items.filter((i) => i.checked).reverse()]
    .filter((i) => i.index !== draft)
    .slice(0, lines);

  return (
    <section aria-label="Quick note" className={tileCls}>
      <div className="flex items-center justify-between">
        <Link href="/notes" className="min-w-0 no-underline hover:underline">
          <TileTitle>Notes</TileTitle>
        </Link>
      </div>
      <Link href={`/notes/${state.id}`} className="text-text w-fit text-[15px] font-medium no-underline hover:underline">
        Quick note
      </Link>
      {state.locked ? (
        <span className="text-muted text-[13px]">The quick note is locked.</span>
      ) : (
        <div className="flex min-h-0 flex-col gap-2">
          {!visible.length && <span className="text-faint text-[13px]">Nothing jotted yet.</span>}
          {visible.map((it) => (
            <div key={it.index} className="flex items-start gap-2 text-[13px] leading-[1.4]">
              <input
                type="checkbox"
                className="round-check mt-px"
                checked={it.checked}
                aria-label={`Done: ${it.text}`}
                onChange={(e) => void send({ action: "toggle", index: it.index, checked: e.target.checked })}
              />
              <textarea
                rows={1}
                value={edits[it.index] ?? it.text}
                aria-label="Checklist line"
                onChange={(e) => onEditLine(it.index, e.target.value.replace(/\n/g, ""))}
                onBlur={() => finishLine(it.index)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    (e.target as HTMLTextAreaElement).blur();
                  }
                }}
                className={cn(
                  "field-sizing-content min-w-0 flex-1 resize-none border-0 bg-transparent p-0 text-[13px] leading-[1.4] outline-none",
                  it.checked ? "text-muted line-through" : "text-text",
                )}
              />
            </div>
          ))}
        </div>
      )}
      {recent && recent.length > 0 && (
        <div className="border-line flex flex-col gap-1 border-t pt-3">
          {recent.map((n) => (
            <Link key={n.id} href={`/notes/${n.id}`} className="text-text-soft hover:text-text flex items-baseline justify-between gap-3 text-[13px] no-underline transition-colors duration-150">
              <span className="truncate">{n.title}</span>
              <span className="text-faint num shrink-0 font-mono text-[12px]">{relTime(n.updatedAt)}</span>
            </Link>
          ))}
        </div>
      )}
      {!state.locked && (
        <input
          value={text}
          onChange={(e) => onJot(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              commitJot();
            }
          }}
          onBlur={() => text.trim() && commitJot()}
          placeholder="+ Jot something…"
          aria-label="Add to quick note"
          className="bg-inner border-border text-text placeholder:text-faint hover:border-border-strong rounded-inner h-9 border px-3 text-[13px] transition-colors duration-150"
        />
      )}
    </section>
  );
}

/** L: one pinned note, fully editable in the tile. */
export function PinnedNoteTile({ note }: { note: NoteFull }) {
  return (
    <section aria-label={`Pinned note: ${note.title}`} className={cn(tileCls, "gap-2")}>
      <div className="flex items-center justify-between gap-3">
        <Link href="/notes" className="min-w-0 no-underline hover:underline">
          <TileTitle>Notes</TileTitle>
        </Link>
        <span className="text-faint text-[12px]">{note.isQuick ? "Quick note" : "Pinned"}</span>
      </div>
      <Link href={`/notes/${note.id}`} className="text-text w-fit text-[15px] font-medium no-underline hover:underline">
        {note.title}
      </Link>
      <div className="flex max-h-[420px] min-h-0 flex-1 flex-col">
        <NoteEditor note={note} compact />
      </div>
    </section>
  );
}
