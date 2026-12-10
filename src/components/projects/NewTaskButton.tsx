"use client";
import { useState, useTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Plus } from "lucide-react";
import { PillButton, Field, fieldClass } from "@/components/ui/primitives";
import { useDatePrefs, useFormatDate } from "@/components/ui/date";
import { formatTime } from "@/lib/format-date";
import { createTaskAction } from "@/app/(app)/projects/actions";
import { ClearButton, PickValue } from "./DetailPanel";
import { Modal } from "./Modal";
import { useToast } from "./Toast";

/**
 * "New task" pill + dialog (title, project, due). `/projects?new=1` opens it.
 * After saving, the toast offers "Open" so the task is one click away wherever it landed.
 */
export function NewTaskButton({
  projects,
  defaultProjectId,
  label = "New task",
  variant = "primary",
}: {
  projects: { id: number; name: string }[];
  defaultProjectId?: number;
  label?: string;
  variant?: "primary" | "soft";
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const urlOpen = params.get("new") === "1";
  const [manual, setManual] = useState(false);
  const open = manual || urlOpen;
  const [error, setError] = useState<string | null>(null);
  const [day, setDay] = useState("");
  const [time, setTime] = useState("");
  const [pending, start] = useTransition();
  const toast = useToast();
  const fmt = useFormatDate();
  const datePrefs = useDatePrefs();

  const close = () => {
    setManual(false);
    setError(null);
    setDay("");
    setTime("");
    if (urlOpen) {
      const next = new URLSearchParams(params);
      next.delete("new");
      router.replace(next.size ? `${pathname}?${next}` : pathname, { scroll: false });
    }
  };

  const submit = (fd: FormData) => {
    const title = String(fd.get("title") ?? "").trim();
    if (!title) return setError("Give the task a title.");
    const projectId = Number(fd.get("project")) || null;
    const due = day ? (time ? `${day} ${time}` : day) : null;
    start(async () => {
      const res = await createTaskAction({ title, projectId, due });
      if (!res.ok) return setError(res.error);
      close();
      const id = (res.data as { id: number }).id;
      const href = projectId ? `/projects/${projectId}?task=${id}` : `/projects?task=${id}`;
      const where = projectId ? projects.find((p) => p.id === projectId)?.name : null;
      toast({
        text: where && projectId !== defaultProjectId ? `Task added to ${where}` : "Task added",
        action: { label: "Open", onClick: () => router.push(href, { scroll: false }) },
      });
    });
  };

  // Time as "14:30" for the picker, shown through the user's time format.
  const timeText = time ? formatTime(new Date(`2000-01-01T${time}:00Z`), { ...datePrefs, timeZone: "UTC" }) : "";

  return (
    <>
      <PillButton variant={variant} className="whitespace-nowrap" onClick={() => setManual(true)}>
        <Plus size={15} aria-hidden className="-ml-1" />
        {label}
      </PillButton>
      <Modal open={open} onClose={close} title="New task">
        <form action={submit} className="flex flex-col gap-4">
          <Field label="Title">
            <input name="title" required autoComplete="off" className={fieldClass} placeholder="What needs doing?" />
          </Field>
          <Field label="Project">
            <select name="project" defaultValue={defaultProjectId ?? projects[0]?.id ?? ""} className={fieldClass}>
              <option value="">No project</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </Field>
          <div className="flex flex-col gap-1.5">
            <span className="lbl">Due</span>
            <div className="-mx-2 flex min-h-8 flex-wrap items-center gap-0.5">
              <PickValue kind="date" label="Due date" value={day} text={day ? fmt(day) : ""} empty="Set due date" onPick={setDay} />
              {day && <PickValue kind="time" label="Due time" value={time} text={timeText} empty="Add time" onPick={setTime} />}
              {day && (
                <ClearButton
                  label="Clear due date"
                  onClick={() => {
                    setDay("");
                    setTime("");
                  }}
                />
              )}
            </div>
          </div>
          {error && (
            <span role="alert" className="text-accent text-[13px]">
              {error}
            </span>
          )}
          <div className="flex justify-end gap-2">
            <PillButton type="button" variant="ghost" onClick={close}>
              Cancel
            </PillButton>
            <PillButton type="submit" variant="primary" disabled={pending}>
              {pending ? "Adding…" : "Add task"}
            </PillButton>
          </div>
        </form>
      </Modal>
    </>
  );
}
