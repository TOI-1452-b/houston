"use client";
// Urgent card rows with Make task (asks for the project) and Dismiss (VITA-96).
import { useRef, useState, useTransition } from "react";
import Link from "next/link";
import { PillButton, fieldClass, Field } from "@/components/ui/primitives";
import { ScrollArea } from "@/components/ui/layout";
import { cn } from "@/lib/cn";
import { dismissAction, makeTaskAction, restoreAction } from "@/app/(app)/news/actions";
import type { FeedRow } from "@/app/(app)/news/format";

export function UrgentList({ items, projects }: { items: FeedRow[]; projects: { id: number; name: string }[] }) {
  const [pending, start] = useTransition();
  const [task, setTask] = useState<FeedRow | null>(null);
  const [notice, setNotice] = useState<{ text: string; undo?: number; href?: string } | null>(null);

  const dismiss = (id: number) =>
    start(async () => {
      await dismissAction(id);
      setNotice({ text: "Dismissed. The score is kept.", undo: id });
    });

  return (
    <>
      <ScrollArea maxHeight={420} label="Urgent items">
        {items.map((u) => (
          <div key={u.id} className="border-line flex flex-wrap items-baseline gap-x-7 gap-y-2 border-t py-5">
            <span className="text-accent w-8 font-mono text-lg">{u.score}</span>
            <span className="flex min-w-0 flex-[1_1_420px] flex-col gap-1">
              {u.url ? (
                <a href={u.url} target="_blank" rel="noreferrer" className="text-lg leading-[1.4] no-underline hover:underline">
                  {u.title}
                </a>
              ) : (
                <span className="text-lg leading-[1.4]">{u.title}</span>
              )}
              <span className="text-muted font-mono text-[11px]">
                {u.source}
                {u.matchedRule ? ` · rule “${u.matchedRule}”` : ""}
                {u.reason ? ` · ${u.reason}` : ""}
              </span>
            </span>
            <span className="flex gap-4">
              <PillButton variant="soft" size="sm" onClick={() => setTask(u)} disabled={pending}>
                Make task
              </PillButton>
              <PillButton variant="soft" size="sm" onClick={() => dismiss(u.id)} disabled={pending}>
                Dismiss
              </PillButton>
            </span>
          </div>
        ))}
      </ScrollArea>
      {notice && (
        <div role="status" className="text-muted border-line flex items-center gap-4 border-t pt-4 text-[13px]">
          <span>{notice.text}</span>
          {notice.href && (
            <Link href={notice.href} className="lbl hover:text-text">
              Open →
            </Link>
          )}
          {notice.undo != null && (
            <button
              className="lbl hover:text-text cursor-pointer"
              onClick={() =>
                start(async () => {
                  await restoreAction(notice.undo!);
                  setNotice(null);
                })
              }
            >
              Undo
            </button>
          )}
        </div>
      )}
      {task && (
        <MakeTaskDialog
          item={task}
          projects={projects}
          onClose={() => setTask(null)}
          onDone={(href) => {
            setTask(null);
            setNotice({ text: "Task created.", href });
          }}
        />
      )}
    </>
  );
}

function MakeTaskDialog({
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
      className={cn(
        "bg-card border-border text-text m-auto w-[min(520px,calc(100vw-32px))] rounded-[24px] border p-0",
        "backdrop:bg-black/60",
      )}
    >
      <form
        className="flex flex-col gap-5 px-7 py-6"
        onSubmit={(e) => {
          e.preventDefault();
          start(async () => {
            const r = await makeTaskAction(item.id, projectId ? Number(projectId) : null, title);
            if (!r.ok) return setError(r.error);
            onDone(r.projectId ? `/projects/${r.projectId}` : "/projects");
          });
        }}
      >
        <span id="make-task-title" className="lbl">
          Make task from news
        </span>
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
        <p className="text-muted m-0 text-[13px]">The task links back to this item. Priority: high for urgent items.</p>
        {error && <p className="text-accent m-0 text-[13px]">{error}</p>}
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
