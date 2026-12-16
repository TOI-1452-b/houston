"use client";
import { useState, useTransition } from "react";
import { PillButton, fieldClass } from "@/components/ui/primitives";
import type { ModuleId } from "@/lib/modules";
import { Dialog } from "./Dialog";
import { deleteModuleDataAction } from "./actions";

/** "Delete module data" with a typed confirmation. */
export function DeleteModuleData({
  module,
  label,
  what,
  disabled,
}: {
  module: ModuleId;
  label: string;
  what: string;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [pending, start] = useTransition();
  const word = "delete";
  return (
    <>
      <PillButton variant="ghost" size="sm" disabled={disabled} onClick={() => setOpen(true)}>
        Delete data
      </PillButton>
      <Dialog
        open={open}
        onClose={() => {
          setOpen(false);
          setTyped("");
        }}
        label={`Delete ${label} data`}
      >
        <form
          className="flex flex-col gap-4 p-6 max-sm:p-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (typed.trim().toLowerCase() !== word) return;
            start(async () => {
              await deleteModuleDataAction(module);
              setOpen(false);
              setTyped("");
            });
          }}
        >
          <span className="text-text text-[17px] leading-6 font-medium tracking-[-0.02em]">Delete {label} data</span>
          <p className="text-text-soft m-0 text-[15px] leading-relaxed">
            This permanently deletes {what}. It cannot be undone. Type <span className="font-mono">{word}</span> to
            confirm.
          </p>
          <input
            autoFocus
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            aria-label={`Type ${word} to confirm`}
            className={fieldClass}
          />
          <div className="flex justify-end gap-2">
            <PillButton type="button" variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </PillButton>
            <PillButton type="submit" variant="danger" disabled={pending || typed.trim().toLowerCase() !== word}>
              {pending ? "Deleting" : "Delete"}
            </PillButton>
          </div>
        </form>
      </Dialog>
    </>
  );
}
