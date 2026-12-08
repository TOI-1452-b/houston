"use client";
import { useState, useTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { PillButton, Field, fieldClass } from "@/components/ui/primitives";
import { createTaskAction } from "@/app/(app)/projects/actions";
import { Modal } from "./Modal";
import { useToast } from "./Toast";

/** "+ New task" pill + modal (title, project, due). `/projects?new=1` opens it. */
export function NewTaskButton({
  projects,
  defaultProjectId,
  label = "+ New task",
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
  const [pending, start] = useTransition();
  const toast = useToast();

  const close = () => {
    setManual(false);
    setError(null);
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
    const day = String(fd.get("dueDay") ?? "");
    const time = String(fd.get("dueTime") ?? "");
    const due = day ? (time ? `${day} ${time}` : day) : null;
    start(async () => {
      const res = await createTaskAction({ title, projectId, due });
      if (!res.ok) return setError(res.error);
      close();
      toast({ text: `Task "${title}" added` });
    });
  };

  return (
    <>
      <PillButton variant={variant} className="whitespace-nowrap" onClick={() => setManual(true)}>
        {label}
      </PillButton>
      <Modal open={open} onClose={close} title="New task">
        <form action={submit} className="flex flex-col gap-4">
          <Field label="Title">
            <input name="title" autoFocus required className={fieldClass} placeholder="What needs doing?" />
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
          <div className="grid grid-cols-[1fr_120px] gap-3">
            <Field label="Due">
              <input type="date" name="dueDay" className={fieldClass} />
            </Field>
            <Field label="Time (optional)">
              <input type="time" name="dueTime" className={fieldClass} />
            </Field>
          </div>
          {error && <span className="text-accent text-[13px]">{error}</span>}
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
