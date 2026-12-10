"use client";
// Max upload size; saved by the settings modal's "Save changes" (VITA-113).
import { useState } from "react";
import { fieldClass } from "@/components/ui/primitives";
import { SettingRow } from "@/components/settings/rows";
import { cn } from "@/lib/cn";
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
    <SettingRow
      id="storage-max-upload"
      title="Largest upload"
      description={error ? <span className="text-accent">{error}</span> : "PDFs bigger than this are refused."}
      htmlFor="storage-max-upload-input"
    >
      <span className="flex items-center gap-2">
        <input
          id="storage-max-upload-input"
          className={cn(fieldClass, "w-28 text-right")}
          type="number"
          min={1}
          max={2000}
          value={v}
          onChange={(e) => setV(e.target.value)}
        />
        <span className="text-muted text-[13px]">MB</span>
      </span>
    </SettingRow>
  );
}
