"use client";
import { useOptimistic, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { cn } from "@/lib/cn";
import { useFormatDate } from "@/components/ui/date";
import { MarkdownField } from "./Markdown";
import {
  ACTOR_LABEL,
  MILESTONE_STATE_LABEL,
  STATUS_LABEL,
  TASK_STATUSES,
  dayInTz,
  timeInTz,
  type Actor,
  type Priority,
  type TaskStatus,
} from "@/server/projects/rules";
import {
  addChecklistAction,
  deleteChecklistAction,
  deleteMilestoneAction,
  deleteTaskAction,
  linkTaskAction,
  restoreTaskAction,
  setMilestoneStatusAction,
  toggleChecklistAction,
  updateMilestoneAction,
  updateTaskAction,
  type ActionResult,
} from "@/app/(app)/projects/actions";
import { fmtEstimate, parseEstimate, PRIORITY_LABEL } from "./format";
import { useToast } from "./Toast";
import type { MilestoneItem, Option, Prefs, TaskDetail } from "./types";

const fld =
  "bg-ground border border-line rounded-xl text-text px-3 py-[9px] text-[13px] w-full outline-none focus:border-border-strong disabled:opacity-50";
const fldMono = cn(fld, "font-mono");

function Lbl({ children, plain }: { children: React.ReactNode; plain?: boolean }) {
  // .lbl is unlayered CSS, so override with inline style rather than utilities.
  return (
    <span className="lbl" style={plain ? { textTransform: "none", letterSpacing: 0 } : undefined}>
      {children}
    </span>
  );
}

function F({ label, plain, children, className }: { label: string; plain?: boolean; children: React.ReactNode; className?: string }) {
  return (
    <label className={cn("flex min-w-0 flex-col gap-1", className)}>
      <Lbl plain={plain}>{label}</Lbl>
      {children}
    </label>
  );
}

/** Panel chrome: 380px right column on desktop, bottom sheet on phones. Own scroll. */
export function PanelShell({
  kind,
  code,
  onClose,
  children,
}: {
  kind: string;
  code: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <aside
      aria-label={`${kind} details`}
      className={cn(
        "flex flex-col gap-3.5 overflow-y-auto bg-[#121211] px-6 pt-[22px] pb-10",
        // phone: bottom sheet
        "fixed inset-x-0 bottom-0 z-40 max-h-[78dvh] rounded-t-[24px] border-t border-[#2a2a28] shadow-[0_-16px_40px_rgba(0,0,0,.5)]",
        // desktop: right column
        "md:static md:z-auto md:max-h-none md:w-[380px] md:shrink-0 md:rounded-none md:border-t-0 md:border-l md:border-[#1C1C1B] md:shadow-none",
      )}
    >
      <span aria-hidden className="mx-auto -mt-2 mb-1 h-1 w-10 rounded-full bg-[#34342F] md:hidden" />
      <div className="flex items-center justify-between">
        <span className="lbl">
          {kind} · <span className="text-text">{code}</span>
        </span>
        <button
          aria-label="Close details"
          onClick={onClose}
          className="bg-chip text-text hover:bg-[#2A2A28] cursor-pointer rounded-full px-2.5 py-1 text-[13px]"
        >
          ✕
        </button>
      </div>
      {children}
    </aside>
  );
}

function useSaver() {
  const [, start] = useTransition();
  const toast = useToast();
  return (fn: () => Promise<ActionResult>, onDone?: () => void) =>
    start(async () => {
      const res = await fn();
      if (!res.ok) toast({ text: res.error, tone: "error" });
      else onDone?.();
    });
}

function Stamps({ createdAt, createdBy, updatedAt, updatedBy }: { createdAt: string; createdBy: Actor; updatedAt: string; updatedBy: Actor; prefs?: Prefs }) {
  const fmt = useFormatDate();
  return (
    <div className="flex flex-col gap-1 rounded-xl bg-[#1A1A19] px-3 py-2.5">
      <span className="text-muted text-[12px]">
        Created <span className="num font-mono">{fmt(createdAt, { time: true })}</span> by {actorName(createdBy)}
      </span>
      <span className="text-muted text-[12px]">
        Updated <span className="num font-mono">{fmt(updatedAt, { time: true })}</span> by {actorName(updatedBy)}
      </span>
    </div>
  );
}

/** "you" / "Claude (MCP)" / "the system" for the stamps line. */
const actorName = (a: Actor) => (a === "user" ? "you" : a === "claude_mcp" ? "Claude (MCP)" : ACTOR_LABEL[a].toLowerCase());

const localDay = (iso: string | null, tz: string) => (iso ? dayInTz(new Date(iso), tz) : "");
const localTime = (iso: string | null, tz: string) => (iso ? timeInTz(new Date(iso), tz) : "");
const localDateTime = (iso: string | null, tz: string) => (iso ? `${localDay(iso, tz)}T${localTime(iso, tz)}` : "");
const fromLocalDateTime = (v: string) => (v ? v.replace("T", " ") : null);

/* ======================= Task ======================= */

export function TaskPanel({
  task,
  milestones,
  projects,
  prefs,
  onClose,
}: {
  task: TaskDetail;
  milestones: Option[];
  projects: Option[];
  prefs: Prefs;
  onClose: () => void;
}) {
  const save = useSaver();
  const toast = useToast();
  const { tz } = prefs;
  const upd = (patch: Parameters<typeof updateTaskAction>[1]) => save(() => updateTaskAction(task.id, patch));
  const dueDayRef = useRef<HTMLInputElement>(null);
  const dueTimeRef = useRef<HTMLInputElement>(null);
  const [estimateError, setEstimateError] = useState<string | null>(null);

  const saveDue = () => {
    const d = dueDayRef.current?.value ?? "";
    const t = dueTimeRef.current?.value ?? "";
    upd({ due: d ? (t ? `${d} ${t}` : d) : null });
  };

  const del = () =>
    save(async () => {
      const res = await deleteTaskAction(task.id);
      if (res.ok) {
        onClose();
        const snap = res.data;
        toast({
          text: `Task "${task.title}" deleted`,
          action: { label: "Undo", onClick: () => save(() => restoreTaskAction(snap)) },
        });
      }
      return res;
    });

  const v = (x: string | null | undefined) => x ?? "";

  return (
    <PanelShell kind="Task" code={task.code} onClose={onClose}>
      <input
        key={`title-${task.title}`}
        defaultValue={task.title}
        aria-label="Title"
        onBlur={(e) => e.target.value.trim() && e.target.value !== task.title && upd({ title: e.target.value })}
        onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
        className={cn(fld, "font-display px-3 py-2.5 text-[20px] font-light")}
      />
      <div className="grid grid-cols-2 gap-2.5">
        <F label="Status">
          <select key={`st-${task.status}`} defaultValue={task.status} onChange={(e) => upd({ status: e.target.value as TaskStatus })} className={fld}>
            {TASK_STATUSES.map((s) => (
              <option key={s} value={s}>
                {STATUS_LABEL[s]}
              </option>
            ))}
          </select>
        </F>
        <F label="Milestone">
          <select
            key={`ms-${task.milestoneId}`}
            defaultValue={task.milestoneId ?? ""}
            onChange={(e) => upd({ milestoneId: Number(e.target.value) || null })}
            className={fld}
            disabled={!task.projectId}
          >
            <option value="">None</option>
            {milestones.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        </F>
        <F label="Priority">
          <select key={`pr-${task.priority}`} defaultValue={task.priority} onChange={(e) => upd({ priority: e.target.value as Priority })} className={fld}>
            {(["high", "medium", "low"] as const).map((p) => (
              <option key={p} value={p}>
                {PRIORITY_LABEL[p]}
              </option>
            ))}
          </select>
        </F>
        <F label="Project">
          <select
            key={`pj-${task.projectId}`}
            defaultValue={task.projectId ?? ""}
            onChange={(e) => upd({ projectId: Number(e.target.value) || null })}
            className={fld}
          >
            <option value="">No project</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </F>
      </div>

      <span className="lbl mt-1">Dates</span>
      <div className="grid grid-cols-2 gap-2.5">
        <F label="Start date" plain>
          <input
            type="date"
            key={`sd-${task.startDate}`}
            defaultValue={v(task.startDate)}
            onChange={(e) => upd({ startDate: e.target.value || null })}
            className={fldMono}
          />
        </F>
        <div className="flex min-w-0 flex-col gap-1">
          <Lbl plain>Due date</Lbl>
          <div className="flex gap-1.5">
            <input
              ref={dueDayRef}
              type="date"
              aria-label="Due date"
              key={`dd-${task.dueAt}`}
              defaultValue={localDay(task.dueAt, tz)}
              onChange={saveDue}
              className={cn(fldMono, "min-w-0 px-2")}
            />
          </div>
          <input
            ref={dueTimeRef}
            type="time"
            aria-label="Due time (optional)"
            key={`dt-${task.dueAt}-${task.dueHasTime}`}
            defaultValue={task.dueHasTime ? localTime(task.dueAt, tz) : ""}
            onBlur={saveDue}
            className={cn(fldMono, "px-2")}
          />
        </div>
        <F label="Completed" plain>
          <input
            type="datetime-local"
            key={`cp-${task.completedAt}`}
            defaultValue={localDateTime(task.completedAt, tz)}
            disabled={task.status !== "done"}
            title={task.status !== "done" ? "Set automatically when the task moves to Done" : undefined}
            onBlur={(e) => upd({ completedAt: fromLocalDateTime(e.target.value) })}
            className={cn(fldMono, "px-2")}
          />
        </F>
        <F label="Estimate" plain>
          <input
            key={`es-${task.estimateMinutes}`}
            defaultValue={fmtEstimate(task.estimateMinutes)}
            placeholder="e.g. 6 h"
            onBlur={(e) => {
              try {
                const m = parseEstimate(e.target.value);
                setEstimateError(null);
                if (m !== task.estimateMinutes) upd({ estimateMinutes: m });
              } catch (err) {
                setEstimateError((err as Error).message);
              }
            }}
            className={fldMono}
          />
          {estimateError && <span className="text-accent text-[11px]">{estimateError}</span>}
        </F>
        <F label="Reminder" plain className="col-span-2">
          <input
            type="datetime-local"
            key={`rm-${task.reminder}`}
            defaultValue={localDateTime(task.reminder, tz)}
            onBlur={(e) => upd({ reminder: fromLocalDateTime(e.target.value) })}
            className={fldMono}
          />
          <span className="text-faint text-[11px]">Sent through your notification settings.</span>
        </F>
        {task.startedAt && (
          <span className="text-muted col-span-2 text-[12px]">
            Started <DateLine value={task.startedAt} />
          </span>
        )}
      </div>

      <Stamps createdAt={task.createdAt} createdBy={task.createdBy} updatedAt={task.updatedAt} updatedBy={task.updatedBy} prefs={prefs} />

      <F label="Description">
        <MarkdownField
          key={`ds-${task.id}`}
          value={v(task.description)}
          onSave={(next) => upd({ description: next || null })}
          className={fld}
        />
      </F>

      <Checklist task={task} />
      <Links task={task} />

      <div className="mt-2 flex items-center justify-between">
        <button onClick={del} className="bg-chip text-accent cursor-pointer rounded-full px-3.5 py-2 text-[13px] hover:bg-[#2A2A28]">
          Delete
        </button>
        <span className="text-faint text-[12px]">Claude can edit this too</span>
      </div>
    </PanelShell>
  );
}

function Checklist({ task }: { task: TaskDetail }) {
  const save = useSaver();
  const [items, setOpt] = useOptimistic(task.checklist, (xs, a: { id: number; done?: boolean; remove?: boolean }) =>
    a.remove ? xs.filter((x) => x.id !== a.id) : xs.map((x) => (x.id === a.id ? { ...x, done: !!a.done } : x)),
  );
  const [text, setText] = useState("");
  const [, start] = useTransition();
  const done = items.filter((i) => i.done).length;
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex justify-between">
        <Lbl>Checklist</Lbl>
        <span className="text-muted font-mono text-[11px]">{items.length ? `${done} of ${items.length}` : ""}</span>
      </div>
      {items.map((i) => (
        <div key={i.id} className="group flex items-center gap-2.5 text-[13px]">
          <input
            type="checkbox"
            checked={i.done}
            aria-label={i.text}
            onChange={(e) => {
              const d = e.target.checked;
              start(async () => {
                setOpt({ id: i.id, done: d });
                await toggleChecklistAction(i.id, d);
              });
            }}
            className="h-[15px] w-[15px] cursor-pointer accent-[#EDEBE6]"
          />
          <span className={cn("flex-1", i.done ? "text-muted line-through" : "text-text")}>{i.text}</span>
          <button
            aria-label={`Remove ${i.text}`}
            onClick={() =>
              start(async () => {
                setOpt({ id: i.id, remove: true });
                await deleteChecklistAction(i.id);
              })
            }
            className="text-faint hover:text-accent cursor-pointer px-1 opacity-0 group-hover:opacity-100 focus:opacity-100"
          >
            ×
          </button>
        </div>
      ))}
      <input
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && text.trim()) {
            const t = text.trim();
            setText("");
            save(() => addChecklistAction(task.id, t));
          }
        }}
        placeholder="+ Add item, Enter saves"
        aria-label="Add checklist item"
        className={cn(fld, "py-1.5")}
      />
    </div>
  );
}

function Links({ task }: { task: TaskDetail }) {
  const save = useSaver();
  const [kind, setKind] = useState<"mail" | "event" | "news" | "book">("event");
  const [target, setTarget] = useState("");
  return (
    <div className="flex flex-col gap-1.5">
      <Lbl>Linked</Lbl>
      {task.links.map((l) => (
        <span key={`${l.kind}-${l.id}`} className="flex items-center gap-2 rounded-[10px] bg-[#1E1E1C] px-2.5 py-[7px] text-[12px] text-[#C9C6BE]">
          {l.href ? (
            <Link href={l.href} className="flex-1 truncate text-[#C9C6BE] no-underline hover:underline">
              {l.label}
            </Link>
          ) : (
            <span className="flex-1 truncate">{l.label}</span>
          )}
          <button aria-label={`Unlink ${l.label}`} onClick={() => save(() => linkTaskAction(task.id, l.kind, null))} className="text-faint hover:text-accent cursor-pointer">
            ×
          </button>
        </span>
      ))}
      {task.reminder && (
        <span className="rounded-[10px] bg-[#1E1E1C] px-2.5 py-[7px] text-[12px] text-[#C9C6BE]">Reminder set</span>
      )}
      <div className="flex gap-1.5">
        <select value={kind} onChange={(e) => setKind(e.target.value as typeof kind)} className={cn(fld, "w-[110px] py-1.5")} aria-label="Link type">
          <option value="mail">Mail</option>
          <option value="event">Calendar</option>
          <option value="news">News</option>
          <option value="book">Book</option>
        </select>
        <input
          value={target}
          onChange={(e) => setTarget(e.target.value.replace(/\D/g, ""))}
          placeholder="id"
          inputMode="numeric"
          aria-label="Linked item id"
          className={cn(fldMono, "py-1.5")}
          onKeyDown={(e) => {
            if (e.key === "Enter" && target) {
              save(() => linkTaskAction(task.id, kind, Number(target)), () => setTarget(""));
            }
          }}
        />
      </div>
    </div>
  );
}

/* ======================= Milestone ======================= */

export function MilestonePanel({
  milestone,
  projectName,
  tasks,
  prefs,
  onClose,
  onOpenTask,
}: {
  milestone: MilestoneItem;
  projectName: string;
  tasks: { id: number; title: string; status: TaskStatus }[];
  prefs: Prefs;
  onClose: () => void;
  onOpenTask: (id: number) => void;
}) {
  const save = useSaver();
  const m = milestone;
  const { tz } = prefs;
  const upd = (patch: Parameters<typeof updateMilestoneAction>[1]) => save(() => updateMilestoneAction(m.id, patch));
  const done = tasks.filter((t) => t.status === "done").length;
  const statusValue = m.state === "late" ? "late" : m.state;
  return (
    <PanelShell kind="Milestone" code={m.code} onClose={onClose}>
      <input
        key={`n-${m.name}`}
        defaultValue={m.name}
        aria-label="Name"
        onBlur={(e) => e.target.value.trim() && e.target.value !== m.name && upd({ name: e.target.value })}
        onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
        className={cn(fld, "font-display px-3 py-2.5 text-[20px] font-light")}
      />
      <div className="grid grid-cols-2 gap-2.5">
        <F label="Status">
          <select
            key={`s-${statusValue}`}
            defaultValue={statusValue}
            onChange={(e) => save(() => setMilestoneStatusAction(m.id, e.target.value as "planned" | "in_progress" | "done"))}
            className={cn(fld, m.state === "late" && "border-accent text-accent")}
          >
            {m.state === "late" && (
              <option value="late" disabled>
                Late by {m.lateDays} {m.lateDays === 1 ? "day" : "days"}
              </option>
            )}
            <option value="planned">{MILESTONE_STATE_LABEL.planned}</option>
            <option value="in_progress">{MILESTONE_STATE_LABEL.in_progress}</option>
            <option value="done">{MILESTONE_STATE_LABEL.done}</option>
          </select>
        </F>
        <F label="Project">
          <input value={projectName} readOnly className={cn(fld, "text-muted")} />
        </F>
      </div>
      <span className="lbl mt-1">Dates</span>
      <div className="grid grid-cols-2 gap-2.5">
        <F label="Start date" plain>
          <input type="date" key={`sd-${m.startDate}`} defaultValue={m.startDate ?? ""} onChange={(e) => upd({ startDate: e.target.value || null })} className={fldMono} />
        </F>
        <F label="Target date" plain>
          <input
            type="date"
            key={`td-${m.targetDate}`}
            defaultValue={m.targetDate ?? ""}
            onChange={(e) => upd({ targetDate: e.target.value || null })}
            className={cn(fldMono, m.state === "late" && "border-accent")}
          />
        </F>
        <F label="Completed" plain>
          <input
            type="datetime-local"
            key={`c-${m.completedAt}`}
            defaultValue={localDateTime(m.completedAt, tz)}
            onBlur={(e) => upd({ completedAt: fromLocalDateTime(e.target.value) })}
            className={cn(fldMono, "px-2")}
            placeholder="set when done"
          />
        </F>
        <F label="Reminder" plain>
          <input
            type="datetime-local"
            key={`r-${m.reminder}`}
            defaultValue={localDateTime(m.reminder, tz)}
            onBlur={(e) => upd({ reminder: fromLocalDateTime(e.target.value) })}
            className={cn(fldMono, "px-2")}
          />
        </F>
      </div>
      <Stamps createdAt={m.createdAt} createdBy={m.createdBy} updatedAt={m.updatedAt} updatedBy={m.updatedBy} prefs={prefs} />
      <F label="Description">
        <MarkdownField
          key={`d-${m.id}`}
          value={m.description ?? ""}
          onSave={(next) => upd({ description: next || null })}
          className={fld}
        />
      </F>
      <div className="flex flex-col gap-1.5">
        <div className="flex justify-between">
          <Lbl>Tasks in milestone</Lbl>
          <span className="text-muted font-mono text-[11px]">{tasks.length ? `${done} of ${tasks.length} done` : ""}</span>
        </div>
        {tasks.length === 0 && <span className="text-muted text-[13px]">No tasks yet. Pick this milestone in a task.</span>}
        {tasks.map((t) => (
          <button
            key={t.id}
            onClick={() => onOpenTask(t.id)}
            className={cn(
              "flex cursor-pointer items-center gap-2.5 rounded-lg px-1 py-0.5 text-left text-[13px] hover:bg-[#1C1C1B]",
              t.status === "done" ? "text-muted line-through" : "text-text",
            )}
          >
            <span
              aria-hidden
              className={cn("h-[13px] w-[13px] shrink-0 rounded-[4px] border", t.status === "done" ? "bg-text border-text" : "border-faint")}
            />
            {t.title}
            <span className="text-faint ml-auto text-[12px] no-underline">{STATUS_LABEL[t.status]}</span>
          </button>
        ))}
      </div>
      <div className="mt-2 flex items-center justify-between">
        <DeleteMilestone id={m.id} name={m.name} onDone={onClose} />
        <span className="text-faint text-[12px]">
          {m.targetDate ? (
            <>
              Target <DateLine value={m.targetDate} />
            </>
          ) : (
            "Claude can edit this too"
          )}
        </span>
      </div>
    </PanelShell>
  );
}

function DeleteMilestone({ id, name, onDone }: { id: number; name: string; onDone: () => void }) {
  const [confirm, setConfirm] = useState(false);
  const save = useSaver();
  return confirm ? (
    <span className="flex items-center gap-2 text-[13px]">
      Delete “{name}”?
      <button onClick={() => save(() => deleteMilestoneAction(id), onDone)} className="text-accent cursor-pointer underline">
        Yes
      </button>
      <button onClick={() => setConfirm(false)} className="text-muted cursor-pointer">
        No
      </button>
    </span>
  ) : (
    <button onClick={() => setConfirm(true)} className="bg-chip text-accent cursor-pointer rounded-full px-3.5 py-2 text-[13px] hover:bg-[#2A2A28]">
      Delete
    </button>
  );
}

function DateLine({ value }: { value: string }) {
  const fmt = useFormatDate();
  return <span className="num font-mono">{fmt(value, { time: !/^\d{4}-\d{2}-\d{2}$/.test(value) })}</span>;
}
