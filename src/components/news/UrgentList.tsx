"use client";
// Urgent card rows (VITA-96, VITA-144): icon actions Make task (asks for the project) and Dismiss
// (row disappears at once, Undo brings it back).
import { useOptimistic, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { ListPlus, X } from "lucide-react";
import { PillButton, ScoreBadge, fieldClass, Field } from "@/components/ui/primitives";
import { ScrollArea } from "@/components/ui/layout";
import { metaLine } from "@/components/ui/text";
import { cn } from "@/lib/cn";
import { dismissAction, makeTaskAction, restoreAction } from "@/app/(app)/news/actions";
import type { FeedRow } from "@/app/(app)/news/format";
import { taskHref } from "./links";

type Notice = { text: string; undo?: FeedRow; href?: string };

export function UrgentList({ items, projects }: { items: FeedRow[]; projects: { id: number; name: string }[] }) {
  const [, start] = useTransition();
  const [task, setTask] = useState<FeedRow | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  // Dismissed rows vanish immediately; the server refresh then drops them for real.
  const [hidden, hide] = useOptimistic<number[], number>([], (ids, id) => [...ids, id]);
  const visible = items.filter((u) => !hidden.includes(u.id));

  const dismiss = (u: FeedRow) =>
    start(async () => {
      hide(u.id);
      setNotice({ text: `Dismissed “${shorten(u.title)}”.`, undo: u });
      await dismissAction(u.id);
    });

  const undo = (u: FeedRow) =>
    start(async () => {
      setNotice({ text: "Restoring…" });
      await restoreAction(u.id);
      setNotice(null);
    });

  return (
    <>
      {visible.length ? (
        <ScrollArea maxHeight={420} label="Urgent items">
          {visible.map((u) => (
            <UrgentRow key={u.id} u={u} onTask={() => setTask(u)} onDismiss={() => dismiss(u)} />
          ))}
        </ScrollArea>
      ) : (
        <p className="text-muted border-line m-0 border-t py-5 text-sm">All urgent items are handled.</p>
      )}
      {notice && (
        <div role="status" className="text-muted border-line flex flex-wrap items-center gap-x-4 gap-y-1 border-t pt-4 text-[13px]">
          <span className="min-w-0">{notice.text}</span>
          {notice.href && (
            <Link href={notice.href} className="text-text underline-offset-2 hover:underline">
              Open task
            </Link>
          )}
          {notice.undo && (
            <button className="text-text rounded-chip cursor-pointer underline-offset-2 hover:underline" onClick={() => undo(notice.undo!)}>
              Undo
            </button>
          )}
          <button
            className="text-muted hover:text-text hover:bg-card-hover ml-auto grid h-8 w-8 rounded-full cursor-pointer place-items-center transition-colors duration-150"
            aria-label="Close message"
            title="Close"
            onClick={() => setNotice(null)}
          >
            <X size={14} aria-hidden />
          </button>
        </div>
      )}
      {task && (
        <MakeTaskDialog
          item={task}
          projects={projects}
          onClose={() => setTask(null)}
          onDone={(href) => {
            setTask(null);
            setNotice({ text: `Task created from “${shorten(task.title)}”.`, href });
          }}
        />
      )}
    </>
  );
}

function shorten(t: string, n = 48) {
  return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t;
}

function UrgentRow({ u, onTask, onDismiss }: { u: FeedRow; onTask: () => void; onDismiss: () => void }) {
  return (
    <article className="border-line grid grid-cols-[32px_minmax(0,1fr)] items-start gap-x-3 gap-y-2 border-t py-5 sm:grid-cols-[48px_minmax(0,1fr)_auto] sm:gap-x-6">
      <span className="pt-0.5" title={`Score ${u.score} of 100`}>
        {u.score != null && <ScoreBadge score={u.score} size={32} />}
      </span>
      <div className="flex min-w-0 flex-col gap-1">
        {u.url ? (
          <a
            href={u.url}
            target="_blank"
            rel="noreferrer"
            title={u.title}
            className="line-clamp-2 text-[17px] leading-[1.4] font-medium tracking-[-0.02em] no-underline hover:underline"
          >
            {u.title}
          </a>
        ) : (
          <span title={u.title} className="line-clamp-2 text-[17px] leading-[1.4] font-medium tracking-[-0.02em]">
            {u.title}
          </span>
        )}
        {u.reason && <span className="text-text-soft text-[13px] leading-snug">{u.reason}</span>}
        <span className="text-muted text-xs">
          {metaLine(u.source, u.matchedRule ? `Rule “${u.matchedRule}”` : null)}
          {u.tasks > 0 && <span className="text-text-soft">, {u.tasks > 1 ? `${u.tasks} tasks linked` : "Task linked"}</span>}
        </span>
      </div>
      <div className="col-start-2 -ml-2 flex gap-1 sm:col-start-3 sm:row-start-1 sm:ml-0">
        <RowAction label="Make task" onClick={onTask}>
          <ListPlus size={17} aria-hidden />
        </RowAction>
        <RowAction label="Dismiss" onClick={onDismiss}>
          <X size={17} aria-hidden />
        </RowAction>
      </div>
    </article>
  );
}

/** Icon-only row action with aria-label and tooltip (ux-rules 4.6). */
function RowAction({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className="text-muted hover:text-text hover:bg-card-hover grid h-9 w-9 rounded-full cursor-pointer place-items-center transition-colors duration-150 active:translate-y-px"
    >
      {children}
    </button>
  );
}

export function MakeTaskDialog({
  item,
  projects,
  onClose,
  onDone,
}: {
  item: FeedRow;
  projects: { id: number; name: string }[];
  onClose: () => void;
  onDone: (href: string) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [projectId, setProjectId] = useState<string>(projects[0] ? String(projects[0].id) : "");
  const [title, setTitle] = useState(item.title);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  return (
    <dialog
      ref={(el) => {
        ref.current = el;
        if (el && !el.open) el.showModal();
      }}
      onClose={onClose}
      onClick={(e) => e.target === ref.current && ref.current?.close()}
      aria-labelledby="make-task-title"
      data-glass=""
      className={cn(
        "border-border-strong text-text rounded-card shadow-overlay m-auto bg-(--color-card) w-[min(520px,calc(100vw-32px))] border p-0",
        "backdrop:bg-scrim",
      )}
    >
      <form
        className="flex flex-col gap-4 px-4 py-4 sm:px-5"
        onSubmit={(e) => {
          e.preventDefault();
          start(async () => {
            const r = await makeTaskAction(item.id, projectId ? Number(projectId) : null, title);
            if (!r.ok) return setError(r.error);
            onDone(taskHref(r.taskId, r.projectId));
          });
        }}
      >
        <h2 id="make-task-title" className="m-0 text-[17px] font-medium tracking-[-0.02em]">
          Make a task from this item
        </h2>
        <Field label="Title">
          <input className={fieldClass} value={title} onChange={(e) => setTitle(e.target.value)} required autoFocus />
        </Field>
        <Field label="Project">
          <select className={fieldClass} value={projectId} onChange={(e) => setProjectId(e.target.value)}>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
            <option value="">No project (inbox)</option>
          </select>
        </Field>
        <p className="text-muted m-0 text-[13px]">
          {item.tasks
            ? `This item already has ${item.tasks > 1 ? `${item.tasks} tasks` : "a task"}. A new one is added next to it.`
            : "The task links back to this item and gets high priority."}
        </p>
        {error && <p className="text-bad m-0 text-[13px]">{error}</p>}
        <div className="flex justify-end gap-3">
          <PillButton type="button" variant="ghost" onClick={() => ref.current?.close()}>
            Cancel
          </PillButton>
          <PillButton type="submit" variant="primary" disabled={pending || !title.trim()}>
            {pending ? "Creating…" : "Create task"}
          </PillButton>
        </div>
      </form>
    </dialog>
  );
}
