"use client";
// Records a new shortcut for one action: press keys (up to three steps), see clashes, save.
// Plain Enter saves, plain Backspace removes the last key, Esc cancels; Tab still moves focus.
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { eventToStep, shortcutString, type Step } from "@/lib/shortcuts/keys";
import { findConflicts, invalidReason, pageKeyClashes } from "@/lib/shortcuts/match";
import { actionById, PAGE_KEYS } from "@/lib/shortcuts/registry";
import { resetShortcutAction, saveShortcutAction } from "@/server/shortcuts/actions";
import { Keys } from "@/components/ui/kbd";
import { cn } from "@/lib/cn";
import { setOverrides, useBindings, useOverrides } from "./store";

const RESTART_MS = 2000;

export function ShortcutRecorder({ actionId, onDone, variant = "panel" }: { actionId: string; onDone: (message?: string) => void; variant?: "panel" | "inline" }) {
  const action = actionById(actionId);
  const bindings = useBindings();
  const overrides = useOverrides();
  const [steps, setSteps] = useState<Step[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const last = useRef(0);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => ref.current?.focus(), []);

  const current = bindings.find((b) => b.id === actionId)?.keys ?? null;
  const custom = actionId in overrides;
  const invalid = steps.length ? invalidReason(steps) : null;
  const conflicts = useMemo(() => (steps.length && !invalid ? findConflicts(steps, bindings, actionId) : []), [steps, invalid, bindings, actionId]);
  const lockedClash = conflicts.some((c) => actionById(c.id)?.locked);
  const pageClashes = steps.length && !invalid ? pageKeyClashes(steps, PAGE_KEYS) : [];
  const canSave = steps.length > 0 && !invalid && !lockedClash && !pending;

  const save = (keys: string | null, takeOver = false) =>
    start(async () => {
      setError(null);
      const r = await saveShortcutAction(actionId, keys, takeOver);
      if (!r.ok) return setError(r.error);
      setOverrides(r.data);
      onDone(keys ? "Shortcut saved" : "Shortcut turned off");
    });
  const reset = () =>
    start(async () => {
      const r = await resetShortcutAction(actionId);
      if (!r.ok) return setError(r.error);
      setOverrides(r.data);
      onDone("Shortcut reset");
    });

  const onKeyDown = (e: React.KeyboardEvent) => {
    const plain = !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey;
    if (e.key === "Tab" && !e.metaKey && !e.ctrlKey && !e.altKey) return;
    e.preventDefault();
    e.stopPropagation();
    if (plain && e.key === "Escape") return onDone();
    if (plain && e.key === "Enter") {
      if (canSave) save(shortcutString(steps), conflicts.length > 0);
      return;
    }
    if (plain && e.key === "Backspace") {
      setSteps((s) => s.slice(0, -1));
      return;
    }
    const step = eventToStep(e.nativeEvent);
    if (!step) return;
    const now = Date.now();
    const restart = now - last.current > RESTART_MS;
    last.current = now;
    setError(null);
    setSteps((s) => (restart || s.length >= 3 ? [step] : [...s, step]));
  };

  if (!action) return null;
  const label = (id: string) => actionById(id)?.label ?? id;
  let note: { text: string; tone: "warn" | "info" | "muted" };
  if (error) note = { text: error, tone: "warn" };
  else if (invalid) note = { text: invalid, tone: "warn" };
  else if (lockedClash) note = { text: "This clashes with a fixed shortcut.", tone: "warn" };
  else if (conflicts.length)
    note = { text: `Used by ${conflicts.map((c) => `“${label(c.id)}”`).join(", ")}. Saving moves it here and leaves that one without a shortcut.`, tone: "info" };
  else if (pageClashes.length)
    note = { text: `On the ${pageClashes[0].page} page this takes over ${pageClashes[0].label.toLowerCase()}.`, tone: "info" };
  else if (steps.length) note = { text: "Press Enter to save, or keep typing for a sequence.", tone: "muted" };
  else note = { text: "Press the keys, one after another for a sequence. Backspace removes the last one.", tone: "muted" };

  return (
    <div className={cn("flex flex-col", variant === "panel" ? "gap-5 px-5 py-6" : "gap-3")}>
      {variant === "panel" && (
        <div className="flex flex-col gap-1">
          <span className="text-text text-[15px] font-medium">Change shortcut</span>
          <span className="text-muted text-[13px]">
            {action.label}
            {current ? (
              <>
                {" "}
                now uses <Keys keys={current} className="ml-1 align-middle" />
              </>
            ) : (
              " has no shortcut yet."
            )}
          </span>
        </div>
      )}
      <div
        ref={ref}
        tabIndex={0}
        role="textbox"
        aria-label={`New shortcut for ${action.label}`}
        aria-describedby={`rec-note-${actionId}`}
        data-shortcut-recorder=""
        onKeyDown={onKeyDown}
        style={{ outline: "none" }}
        className={cn(
          "border-border-strong bg-inner focus-within:border-accent focus:border-accent flex items-center justify-center rounded-[14px] border transition-colors",
          variant === "panel" ? "h-[88px]" : "h-[56px]",
        )}
      >
        {steps.length ? (
          <Keys keys={steps} size="md" tone="bright" />
        ) : (
          <span className="text-faint text-[14px]">Press the new shortcut</span>
        )}
      </div>
      <p
        id={`rec-note-${actionId}`}
        aria-live="polite"
        className={cn("m-0 min-h-[2.6em] text-[13px] leading-snug text-pretty", note.tone === "warn" ? "text-accent" : note.tone === "info" ? "text-text-soft" : "text-muted")}
      >
        {note.text}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={!canSave}
          onClick={() => save(shortcutString(steps), conflicts.length > 0)}
          className="bg-text text-ground inline-flex h-9 cursor-pointer items-center gap-2 rounded-full px-4 text-[13px] font-medium transition-opacity hover:opacity-90 disabled:cursor-default disabled:opacity-40"
        >
          {conflicts.length ? "Save and move" : "Save"}
        </button>
        <button type="button" onClick={() => onDone()} className="bg-chip text-text-soft hover:text-text h-9 cursor-pointer rounded-full px-4 text-[13px]">
          Cancel
        </button>
        <span className="flex-1" />
        {custom && (
          <button type="button" disabled={pending} onClick={reset} className="text-muted hover:text-text h-9 cursor-pointer rounded-full px-3 text-[13px]">
            Reset to default
          </button>
        )}
        {current && (
          <button type="button" disabled={pending} onClick={() => save(null)} className="text-muted hover:text-text h-9 cursor-pointer rounded-full px-3 text-[13px]">
            Turn off
          </button>
        )}
      </div>
    </div>
  );
}
