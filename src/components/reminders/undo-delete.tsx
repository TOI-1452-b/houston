"use client";
// Delete with undo (ux-rules 4.7): the reminder disappears at once, the real delete runs after
// a few seconds unless "Undo" is pressed. The store lives at module level so the pending delete
// and its toast survive the route change from /reminders/[id] to /reminders.
import { useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { deleteAction } from "@/app/(app)/reminders/actions";

const DELAY_MS = 6000;
type Pending = { id: number; title: string; timer: ReturnType<typeof setTimeout> };

let pending: Pending[] = [];
let error: string | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
const EMPTY: Pending[] = [];

/* ---------- Action toast (Done, Snooze, Duplicate): one line, optional Undo ---------- */

const NOTICE_MS = 8000;
type Notice = { key: number; text: string; undo?: () => Promise<void> | void; undoLabel?: string };
let notice: Notice | null = null;
let noticeTimer: ReturnType<typeof setTimeout> | null = null;
let noticeSeq = 0;

const clearNotice = () => {
  if (noticeTimer) clearTimeout(noticeTimer);
  noticeTimer = null;
  notice = null;
  emit();
};

/** Shows a short confirmation at the bottom. It survives route changes (module-level store). */
export function showNotice(text: string, undo?: Notice["undo"], undoLabel = "Undo") {
  if (noticeTimer) clearTimeout(noticeTimer);
  notice = { key: ++noticeSeq, text, undo, undoLabel };
  noticeTimer = setTimeout(clearNotice, NOTICE_MS);
  emit();
}

export function scheduleDelete(id: number, title: string, onDone?: () => void) {
  const timer = setTimeout(async () => {
    const r = await deleteAction(id);
    pending = pending.filter((p) => p.id !== id);
    error = r.ok ? null : `Couldn't delete "${title}": ${r.error}`;
    emit();
    onDone?.();
  }, DELAY_MS);
  pending = [...pending.filter((p) => p.id !== id), { id, title, timer }];
  error = null;
  // The delete toast replaces any older confirmation.
  if (noticeTimer) clearTimeout(noticeTimer);
  notice = null;
  emit();
}

export function undoDelete(id: number) {
  const p = pending.find((x) => x.id === id);
  if (!p) return;
  clearTimeout(p.timer);
  pending = pending.filter((x) => x.id !== id);
  emit();
}

/** Ids that are about to be deleted; lists hide them. */
export function usePendingDeletes(): number[] {
  const list = useSyncExternalStore(
    subscribe,
    () => pending,
    () => EMPTY,
  );
  return list.map((p) => p.id);
}

const toastClass =
  "bg-card border-border-strong fixed bottom-6 left-1/2 z-50 flex max-w-[calc(100vw-32px)] -translate-x-1/2 items-center gap-4 rounded-full border py-2 pr-2 pl-5 text-sm shadow-xl";
const undoClass =
  "bg-text text-ground hover:bg-white shrink-0 cursor-pointer rounded-full px-3.5 py-1.5 text-[13px] font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";
const quietClass =
  "text-muted hover:text-text shrink-0 cursor-pointer rounded-full px-3 py-1.5 text-[13px] focus-visible:outline-2 focus-visible:outline-accent";

export function UndoToast() {
  const router = useRouter();
  const list = useSyncExternalStore(
    subscribe,
    () => pending,
    () => EMPTY,
  );
  const err = useSyncExternalStore(
    subscribe,
    () => error,
    () => null,
  );
  const note = useSyncExternalStore(
    subscribe,
    () => notice,
    () => null,
  );
  const last = list.at(-1);
  if (!last && !err && note) {
    return (
      <div key={note.key} role="status" className={toastClass}>
        <span className="min-w-0 truncate" title={note.text}>
          {note.text}
        </span>
        {note.undo ? (
          <button
            type="button"
            className={undoClass}
            onClick={async () => {
              const undo = note.undo!;
              clearNotice();
              await undo();
            }}
          >
            {note.undoLabel}
          </button>
        ) : (
          <button type="button" aria-label="Dismiss" className={quietClass} onClick={clearNotice}>
            OK
          </button>
        )}
      </div>
    );
  }
  if (!last && !err) return null;
  return (
    <div role={err ? "alert" : "status"} className={toastClass}>
      <span className="min-w-0 truncate" title={err ?? last?.title}>
        {err ?? `Deleted "${last!.title}"`}
      </span>
      {last && !err ? (
        <button
          type="button"
          className={undoClass}
          onClick={() => {
            undoDelete(last.id);
            router.push(`/reminders/${last.id}`, { scroll: false });
          }}
        >
          Undo
        </button>
      ) : (
        <button
          type="button"
          className={quietClass}
          onClick={() => {
            error = null;
            emit();
          }}
        >
          Dismiss
        </button>
      )}
    </div>
  );
}
