"use client";
import { useState, useTransition } from "react";
import { fieldClass, PillButton } from "@/components/ui/primitives";
import { setMaxUploadMb } from "@/app/(app)/reading/actions";

export function StorageMaxUpload({ initialMb }: { initialMb: number }) {
  const [v, setV] = useState(String(initialMb));
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <form
      className="flex flex-wrap items-end gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          const r = await setMaxUploadMb(Number(v));
          setMsg(r.ok ? "Saved" : r.error);
        });
      }}
    >
      <label className="flex w-40 flex-col gap-1">
        <span className="lbl">Max upload (MB)</span>
        <input className={fieldClass} type="number" min={1} max={2000} value={v} onChange={(e) => setV(e.target.value)} />
      </label>
      <PillButton size="sm" type="submit" disabled={pending || Number(v) === initialMb}>
        Save
      </PillButton>
      {msg && <span className={msg === "Saved" ? "text-ok text-xs" : "text-accent text-xs"}>{msg}</span>}
    </form>
  );
}
