"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Field, PillButton, fieldClass } from "@/components/ui/primitives";
import { PROJECT_STATUS_LABEL, type ProjectStatus } from "@/server/projects/rules";
import { archiveProjectAction, deleteProjectAction, updateProjectAction } from "@/app/(app)/projects/actions";
import { Modal } from "./Modal";
import { useToast } from "./Toast";

export function ProjectSettings({
  project,
}: {
  project: { id: number; name: string; description: string | null; status: ProjectStatus; statusManual: boolean; progress: number | null; archived: boolean };
}) {
  const [open, setOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  const toast = useToast();

  const submit = (fd: FormData) => {
    const status = String(fd.get("status")) as ProjectStatus | "auto";
    const prog = String(fd.get("progress") ?? "").trim();
    start(async () => {
      const res = await updateProjectAction(project.id, {
        name: String(fd.get("name") ?? ""),
        description: String(fd.get("description") ?? "") || null,
        status: status === "auto" && !project.statusManual ? undefined : status,
        progress: prog === "" ? null : Number(prog),
      });
      if (!res.ok) return setError(res.error);
      setOpen(false);
      toast({ text: "Project saved" });
    });
  };

  return (
    <>
      <PillButton variant="soft" className="whitespace-nowrap" onClick={() => setOpen(true)}>
        Project settings
      </PillButton>
      <Modal open={open} onClose={() => setOpen(false)} title="Project settings">
        <form action={submit} className="flex flex-col gap-4">
          <Field label="Name">
            <input name="name" defaultValue={project.name} required className={fieldClass} />
          </Field>
          <Field label="Description">
            <textarea name="description" defaultValue={project.description ?? ""} rows={2} className={fieldClass} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Status" hint="Automatic switches to At risk when a milestone is late.">
              <select name="status" defaultValue={project.statusManual ? project.status : "auto"} className={fieldClass}>
                <option value="auto">Automatic ({PROJECT_STATUS_LABEL[project.status]})</option>
                {(Object.keys(PROJECT_STATUS_LABEL) as ProjectStatus[]).map((s) => (
                  <option key={s} value={s}>
                    {PROJECT_STATUS_LABEL[s]}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Progress %" hint="Empty = done milestones / all.">
              <input name="progress" type="number" min={0} max={100} defaultValue={project.progress ?? ""} className={fieldClass} />
            </Field>
          </div>
          {error && <span className="text-accent text-[13px]">{error}</span>}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex gap-2">
              <PillButton
                type="button"
                variant="ghost"
                size="sm"
                onClick={() =>
                  start(async () => {
                    const res = await archiveProjectAction(project.id, !project.archived);
                    if (!res.ok) return setError(res.error);
                    setOpen(false);
                    if (!project.archived) router.push("/projects");
                  })
                }
              >
                {project.archived ? "Restore" : "Archive"}
              </PillButton>
              {confirmDelete ? (
                <PillButton
                  type="button"
                  variant="danger"
                  size="sm"
                  onClick={() =>
                    start(async () => {
                      const res = await deleteProjectAction(project.id);
                      if (!res.ok) return setError(res.error);
                      router.push("/projects");
                    })
                  }
                >
                  Delete project and all tasks?
                </PillButton>
              ) : (
                <PillButton type="button" variant="danger" size="sm" onClick={() => setConfirmDelete(true)}>
                  Delete
                </PillButton>
              )}
            </div>
            <PillButton type="submit" variant="primary" disabled={pending}>
              Save
            </PillButton>
          </div>
        </form>
      </Modal>
    </>
  );
}
