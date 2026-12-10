"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Field, PillButton, fieldClass } from "@/components/ui/primitives";
import { PROJECT_STATUS_LABEL, type ProjectStatus } from "@/server/projects/rules";
import { archiveProjectAction, deleteProjectAction, updateProjectAction } from "@/app/(app)/projects/actions";
import { Modal } from "./Modal";
import { useToast } from "./Toast";

/**
 * "Project settings" pill + dialog: name, description, status, progress; archive (with undo,
 * stays on the board) and delete (inline confirm naming what goes with it).
 * An archived project shows "Restore" next to it so the way back is obvious.
 */
export function ProjectSettings({
  project,
  taskCount,
}: {
  project: { id: number; name: string; description: string | null; status: ProjectStatus; statusManual: boolean; progress: number | null; archived: boolean };
  /** All tasks of the project (open and done), named in the delete confirmation. */
  taskCount: number;
}) {
  const [open, setOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  const toast = useToast();

  const close = () => {
    setOpen(false);
    setConfirmDelete(false);
    setError(null);
  };

  const submit = (fd: FormData) => {
    const status = String(fd.get("status")) as ProjectStatus | "auto";
    const prog = String(fd.get("progress") ?? "").trim();
    start(async () => {
      const res = await updateProjectAction(project.id, {
        name: String(fd.get("name") ?? ""),
        description: String(fd.get("description") ?? "").trim() || null,
        status: status === "auto" && !project.statusManual ? undefined : status,
        progress: prog === "" ? null : Number(prog),
      });
      if (!res.ok) return setError(res.error);
      close();
      toast({ text: "Project saved" });
    });
  };

  const setArchived = (archived: boolean) =>
    start(async () => {
      const res = await archiveProjectAction(project.id, archived);
      if (!res.ok) return archived ? setError(res.error) : toast({ text: res.error, tone: "error" });
      close();
      toast(
        archived
          ? {
              text: "Project archived, hidden from the projects list",
              action: { label: "Undo", onClick: () => void archiveProjectAction(project.id, false) },
            }
          : { text: "Project restored" },
      );
    });

  const taskWord = `${taskCount} ${taskCount === 1 ? "task" : "tasks"}`;

  return (
    <>
      {project.archived && (
        <PillButton variant="soft" className="whitespace-nowrap" disabled={pending} onClick={() => setArchived(false)}>
          Restore project
        </PillButton>
      )}
      <PillButton variant="soft" className="whitespace-nowrap" onClick={() => setOpen(true)}>
        Project settings
      </PillButton>
      <Modal open={open} onClose={close} title="Project settings">
        <form action={submit} className="flex flex-col gap-4">
          <Field label="Name">
            <input name="name" defaultValue={project.name} required autoComplete="off" className={fieldClass} />
          </Field>
          <Field label="Description">
            <textarea name="description" defaultValue={project.description ?? ""} rows={2} className={fieldClass} />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Status" hint="Automatic turns At risk when a milestone is late.">
              <select name="status" defaultValue={project.statusManual ? project.status : "auto"} className={fieldClass}>
                <option value="auto">Automatic ({PROJECT_STATUS_LABEL[project.status]})</option>
                {(Object.keys(PROJECT_STATUS_LABEL) as ProjectStatus[]).map((s) => (
                  <option key={s} value={s}>
                    {PROJECT_STATUS_LABEL[s]}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Progress (%)" hint="Leave empty to count done milestones.">
              <input name="progress" type="number" inputMode="numeric" min={0} max={100} defaultValue={project.progress ?? ""} className={fieldClass} />
            </Field>
          </div>
          {error && (
            <span role="alert" className="text-accent text-[13px]">
              {error}
            </span>
          )}
          {confirmDelete ? (
            <div role="group" aria-label="Confirm delete" className="border-line flex flex-wrap items-center gap-x-4 gap-y-2 border-t pt-4 text-[13px]">
              <span className="min-w-0 flex-1">
                Delete “{project.name}”{taskCount > 0 && ` and its ${taskWord}`}? This can’t be undone.
              </span>
              <span className="flex gap-2">
                <PillButton type="button" variant="ghost" size="sm" onClick={() => setConfirmDelete(false)}>
                  Keep
                </PillButton>
                <PillButton
                  type="button"
                  variant="danger"
                  size="sm"
                  autoFocus
                  disabled={pending}
                  onClick={() =>
                    start(async () => {
                      const res = await deleteProjectAction(project.id);
                      if (!res.ok) return setError(res.error);
                      router.push("/projects");
                    })
                  }
                >
                  {pending ? "Deleting…" : "Delete project"}
                </PillButton>
              </span>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex gap-2">
                {!project.archived && (
                  <PillButton type="button" variant="ghost" size="sm" disabled={pending} onClick={() => setArchived(true)}>
                    Archive
                  </PillButton>
                )}
                <PillButton type="button" variant="danger" size="sm" onClick={() => setConfirmDelete(true)}>
                  Delete…
                </PillButton>
              </div>
              <PillButton type="submit" variant="primary" disabled={pending}>
                {pending ? "Saving…" : "Save"}
              </PillButton>
            </div>
          )}
        </form>
      </Modal>
    </>
  );
}
