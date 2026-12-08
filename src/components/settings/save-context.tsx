"use client";
// Page-level "Unsaved changes" + "Save changes" for Settings (VITA-113). Sections opt in with
// useSectionSave(id, dirty, save). Leaving the page with unsaved changes asks first.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { PillButton } from "@/components/ui/primitives";

type Saver = () => Promise<string | void>; // returns an error message on failure
type Ctx = { setEntry: (id: string, save: Saver | null) => void };

const SaveCtx = createContext<Ctx | null>(null);
const DirtyCtx = createContext<{ ids: string[]; saveAll: () => Promise<string | null> }>({
  ids: [],
  saveAll: async () => null,
});

export function SettingsSaveProvider({ children }: { children: React.ReactNode }) {
  const savers = useRef(new Map<string, Saver>());
  const [ids, setIds] = useState<string[]>([]);

  const setEntry = useCallback((id: string, save: Saver | null) => {
    if (save) savers.current.set(id, save);
    else savers.current.delete(id);
    setIds([...savers.current.keys()]);
  }, []);

  const saveAll = useCallback(async () => {
    for (const [, save] of [...savers.current]) {
      const err = await save();
      if (err) return err;
    }
    return null;
  }, []);

  const dirty = ids.length > 0;
  useEffect(() => {
    if (!dirty) return;
    const beforeUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    const onClick = (e: MouseEvent) => {
      const a = (e.target as HTMLElement).closest("a");
      if (!a || a.target === "_blank" || !a.href || a.href.startsWith(location.href.split("#")[0] + "#")) return;
      if (!confirm("You have unsaved changes. Leave without saving?")) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener("beforeunload", beforeUnload);
    document.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener("beforeunload", beforeUnload);
      document.removeEventListener("click", onClick, true);
    };
  }, [dirty]);

  const ctx = useMemo(() => ({ setEntry }), [setEntry]);
  const dirtyCtx = useMemo(() => ({ ids, saveAll }), [ids, saveAll]);
  return (
    <SaveCtx.Provider value={ctx}>
      <DirtyCtx.Provider value={dirtyCtx}>{children}</DirtyCtx.Provider>
    </SaveCtx.Provider>
  );
}

/** Registers the section's save function while it has unsaved changes. */
export function useSectionSave(id: string, dirty: boolean, save: Saver) {
  const ctx = useContext(SaveCtx);
  const latest = useRef(save);
  useEffect(() => {
    latest.current = save;
  });
  useEffect(() => {
    if (!ctx) return;
    ctx.setEntry(id, dirty ? () => latest.current() : null);
    return () => ctx.setEntry(id, null);
  }, [ctx, id, dirty]);
}

export function SaveBar() {
  const { ids, saveAll } = useContext(DirtyCtx);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const dirty = ids.length > 0;

  async function save() {
    setBusy(true);
    setError("");
    const err = await saveAll();
    setBusy(false);
    if (err) setError(err);
    else {
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    }
  }

  return (
    <div className="flex items-center gap-3">
      <span className={error ? "text-accent text-[13px]" : "text-muted text-[13px]"} aria-live="polite">
        {error || (dirty ? "Unsaved changes" : saved ? "Saved" : "")}
      </span>
      <PillButton variant="primary" size="sm" disabled={!dirty || busy} onClick={save}>
        {busy ? "Saving…" : "Save changes"}
      </PillButton>
    </div>
  );
}
