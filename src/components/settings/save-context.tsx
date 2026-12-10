"use client";
// Page-level save for Settings (VITA-113, VITA-151). Sections opt in with
// useSectionSave(id, dirty, save). The Save control in the title row shows only while something
// is unsaved (plus a short "Saved" afterwards); leaving the page with unsaved changes asks first.
// Actions with their own button (test email, API key, password, passkeys) save right away.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { PillButton } from "@/components/ui/primitives";
import { cn } from "@/lib/cn";
import { SETTINGS_SECTIONS } from "@/lib/settings-sections";

type Saver = () => Promise<string | void>; // returns an error message on failure
type Ctx = { setEntry: (id: string, save: Saver | null) => void };

const SaveCtx = createContext<Ctx | null>(null);
type Failure = { id: string; error: string } | null;
const DirtyCtx = createContext<{ ids: string[]; saveAll: () => Promise<Failure>; discard: () => void }>({
  ids: [],
  saveAll: async () => null,
  discard: () => {},
});

/** Unsaved section ids, save-all and discard-all (the settings modal asks before closing). */
export const useSettingsDirty = () => useContext(DirtyCtx);

const LEAVE = "You have unsaved changes. Leave without saving?";
const GUARD = "__settingsUnsaved";

export function SettingsSaveProvider({ children }: { children: React.ReactNode }) {
  const savers = useRef(new Map<string, Saver>());
  const [ids, setIds] = useState<string[]>([]);
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const setEntry = useCallback((id: string, save: Saver | null) => {
    if (save) savers.current.set(id, save);
    else savers.current.delete(id);
    setIds([...savers.current.keys()]);
  }, []);

  // Saves every dirty section (one failing doesn't block the others); reports the first failure.
  const saveAll = useCallback(async (): Promise<Failure> => {
    let failure: Failure = null;
    for (const [id, save] of [...savers.current]) {
      const error = await save();
      if (error && !failure) failure = { id, error };
    }
    return failure;
  }, []);

  // Forget every unsaved edit (the sections unmount right after, when the modal closes).
  const discard = useCallback(() => {
    savers.current.clear();
    setIds([]);
  }, []);

  const dirty = ids.length > 0;
  useEffect(() => {
    if (!dirty) return;
    const beforeUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    const onClick = (e: MouseEvent) => {
      const a = (e.target as HTMLElement).closest("a");
      if (!a || a.target === "_blank" || !a.href || e.metaKey || e.ctrlKey || e.shiftKey) return;
      if (a.hasAttribute("data-settings-nav")) return; // moves inside the settings modal
      if (a.href.startsWith(location.href.split("#")[0] + "#")) return;
      if (!confirm(LEAVE)) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    // Browser back/forward: keep a marked copy of the current entry (same Next router state) on
    // top, so "back" first lands on the original entry and we can ask before really leaving.
    history.pushState({ ...(history.state ?? {}), [GUARD]: true }, "", location.href);
    const onPop = () => {
      if (confirm(LEAVE)) {
        window.removeEventListener("popstate", onPop);
        history.back();
      } else {
        history.pushState({ ...(history.state ?? {}), [GUARD]: true }, "", location.href);
      }
    };
    window.addEventListener("beforeunload", beforeUnload);
    window.addEventListener("popstate", onPop);
    document.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener("beforeunload", beforeUnload);
      window.removeEventListener("popstate", onPop);
      document.removeEventListener("click", onClick, true);
      // Saved (still on the page): drop the guard entry again so "back" needs one press.
      setTimeout(() => {
        if (mounted.current && history.state?.[GUARD]) history.back();
      }, 0);
    };
  }, [dirty]);

  const ctx = useMemo(() => ({ setEntry }), [setEntry]);
  const dirtyCtx = useMemo(() => ({ ids, saveAll, discard }), [ids, saveAll, discard]);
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

/**
 * "Unsaved changes in Profile and Storage" (section names in page order). Ids may carry a part
 * after ":" when one section has several savers ("email:smtp", "email:anthropic").
 */
export function unsavedLabel(ids: string[]): string {
  const sections = new Set(ids.map((id) => id.split(":")[0]));
  const names = SETTINGS_SECTIONS.filter((s) => sections.has(s.id)).map((s) => s.name as string);
  for (const id of sections) if (!SETTINGS_SECTIONS.some((s) => s.id === id)) names.push(id);
  if (!names.length) return "Unsaved changes";
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  return `Unsaved changes in ${list}`;
}

type Status = "idle" | "saving" | "saved" | "error";

/**
 * Save control: hidden while nothing is unsaved. ⌘S / Ctrl+S saves too. `floating` (page title
 * row): while the row is scrolled out of view the control floats at the bottom of the screen.
 */
export function SaveBar({ floating = true }: { floating?: boolean } = {}) {
  const { ids, saveAll } = useContext(DirtyCtx);
  const [status, setStatus] = useState<Status>("idle");
  const [error, setError] = useState("");
  const [errorFor, setErrorFor] = useState("");
  const dirty = ids.length > 0;
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const save = useCallback(async () => {
    clearTimeout(timer.current);
    setStatus("saving");
    setError("");
    const failure = await saveAll();
    if (failure) {
      setError(failure.error);
      setErrorFor(failure.id);
      setStatus("error");
      return;
    }
    setStatus("saved");
    timer.current = setTimeout(() => setStatus("idle"), 2500);
  }, [saveAll]);

  useEffect(() => () => clearTimeout(timer.current), []);

  // A save error belongs to its section: once that section has no unsaved edits, drop it.
  if (status === "error" && !ids.includes(errorFor)) {
    setStatus("idle");
    setError("");
  }

  useEffect(() => {
    if (!dirty) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (status !== "saving") void save();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [dirty, save, status]);

  const saving = status === "saving";
  const showSaved = status === "saved" && !dirty;
  const visible = dirty || saving || showSaved;

  // The title row scrolls with the page: while it is out of view, the same control floats at
  // the bottom of the screen so edits further down (Storage, Voice) can still be saved.
  const anchor = useRef<HTMLDivElement>(null);
  const [inView, setInView] = useState(true);
  useEffect(() => {
    const el = anchor.current;
    if (!el || !floating) return;
    const obs = new IntersectionObserver(([e]) => setInView(e.isIntersecting), {
      root: document.getElementById("content"),
    });
    obs.observe(el);
    return () => obs.disconnect();
  }, [floating]);

  const content = showSaved ? (
    <span className="text-ok inline-flex items-center gap-1.5 text-[13px]">
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden>
        <path
          d="M3 8.5l3.2 3L13 4.5"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      Saved
    </span>
  ) : visible ? (
    <>
      <span
        className={cn("min-w-0 truncate text-[13px]", status === "error" ? "text-accent" : "text-muted")}
        title={status === "error" ? error : "Save with ⌘S"}
      >
        {status === "error" ? error : saving ? null : unsavedLabel(ids)}
      </span>
      <PillButton variant="primary" size="sm" disabled={saving} onClick={save} aria-keyshortcuts="Meta+S Control+S">
        {saving ? "Saving…" : status === "error" ? "Try again" : "Save changes"}
      </PillButton>
    </>
  ) : null;

  return (
    <>
      <div ref={anchor} data-savebar="" className="flex min-h-8 min-w-0 items-center gap-3" aria-live="polite">
        {content}
      </div>
      {floating && visible && !inView && (
        <div
          className={cn(
            "bg-card border-border fixed bottom-4 left-1/2 z-30 flex min-h-11 max-w-[calc(100vw-32px)] -translate-x-1/2 items-center gap-3 rounded-full border py-1.5 pl-4 shadow-[0_8px_24px_rgba(0,0,0,.35)]",
            showSaved ? "pr-4" : "pr-1.5",
          )}
        >
          {content}
        </div>
      )}
    </>
  );
}
