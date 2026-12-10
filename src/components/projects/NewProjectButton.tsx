"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { Field, PillButton, fieldClass } from "@/components/ui/primitives";
import { createProjectAction } from "@/app/(app)/projects/actions";
import { Modal } from "./Modal";

/** "New project" pill + dialog (name, description). Opens the new board after saving. */
export function NewProjectButton({ variant = "soft" }: { variant?: "primary" | "soft" }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const close = () => {
    setOpen(false);
    setError(null);
  };

  const submit = (fd: FormData) => {
    const name = String(fd.get("name") ?? "").trim();
    if (!name) return setError("Give the project a name.");
    const description = String(fd.get("description") ?? "").trim() || null;
    start(async () => {
      const res = await createProjectAction({ name, description });
      if (!res.ok) return setError(res.error);
      router.push(`/projects/${(res.data as { id: number }).id}`);
    });
  };

  return (
    <>
      <PillButton variant={variant} className="whitespace-nowrap" onClick={() => setOpen(true)}>
        <Plus size={15} aria-hidden className="-ml-1" />
        New project
      </PillButton>
      <Modal open={open} onClose={close} title="New project">
        <form action={submit} className="flex flex-col gap-4">
          <Field label="Name">
            <input name="name" required autoComplete="off" className={fieldClass} placeholder="e.g. Website relaunch" />
          </Field>
          <Field label="Description (optional)">
            <textarea name="description" rows={2} className={fieldClass} placeholder="One line on what this project is for" />
          </Field>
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
              {pending ? "Creating…" : "Create project"}
            </PillButton>
          </div>
        </form>
      </Modal>
    </>
  );
}
