"use client";
// Max upload size; saved by the Settings page-level "Save changes" pill (VITA-113).
import { useState } from "react";
import { fieldClass } from "@/components/ui/primitives";
import { useSectionSave } from "@/components/settings/save-context";
import { setMaxUploadMb } from "@/app/(app)/reading/actions";

export function StorageMaxUpload({ initialMb }: { initialMb: number }) {
  const [v, setV] = useState(String(initialMb));
  const [saved, setSaved] = useState(initialMb);
  const [error, setError] = useState<string | null>(null);
  useSectionSave("storage", Number(v) !== saved, async () => {
    const r = await setMaxUploadMb(Number(v));
    if (!r.ok) {
      setError(r.error);
      return r.error;
    }
    setError(null);
    setSaved(Number(v));
  });
  return (
    <div className="flex flex-wrap items-end gap-3">
      <label className="flex w-40 flex-col gap-1">
        <span className="lbl">Max upload (MB)</span>
        <input className={fieldClass} type="number" min={1} max={2000} value={v} onChange={(e) => setV(e.target.value)} />
      </label>
      {error && <span className="text-accent text-xs">{error}</span>}
    </div>
  );
}
