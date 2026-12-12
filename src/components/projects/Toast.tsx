"use client";
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { X } from "lucide-react";

type ToastInput = { text: string; action?: { label: string; onClick: () => void }; tone?: "neutral" | "error"; duration?: number };
type ToastItem = ToastInput & { id: number };

const Ctx = createContext<(t: ToastInput) => void>(() => {});

/** Toasts with an optional action ("Moved to Done", Undo). Bottom center, one polite live region.
 *  Hovering or focusing the toasts pauses their timers, so Undo stays reachable (PROJ-12). */
export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const seq = useRef(0);
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>());
  const durations = useRef(new Map<number, number>());
  const paused = useRef(false);

  const dismiss = useCallback((id: number) => {
    setItems((xs) => xs.filter((x) => x.id !== id));
    clearTimeout(timers.current.get(id));
    timers.current.delete(id);
    durations.current.delete(id);
  }, []);

  const arm = useCallback((id: number) => {
    clearTimeout(timers.current.get(id));
    timers.current.set(id, setTimeout(() => dismiss(id), durations.current.get(id)));
  }, [dismiss]);

  const show = useCallback(
    (t: ToastInput) => {
      const id = ++seq.current;
      setItems((xs) => [...xs.slice(-2), { ...t, id }]);
      durations.current.set(id, t.duration ?? (t.action ? 10_000 : 4000));
      if (!paused.current) arm(id);
    },
    [arm],
  );

  // Paused while the pointer or focus is on a toast; restarted (full time) when it leaves.
  const pause = () => {
    paused.current = true;
    timers.current.forEach((t) => clearTimeout(t));
  };
  const resume = (e: React.FocusEvent | React.PointerEvent) => {
    const box = e.currentTarget as HTMLElement;
    if (box.matches(":hover") || box.contains(document.activeElement)) return;
    paused.current = false;
    durations.current.forEach((_, id) => arm(id));
  };

  // The last toast can vanish under the pointer without a pointerleave: don't stay paused then.
  useEffect(() => {
    if (!items.length) paused.current = false;
  }, [items.length]);

  useEffect(() => {
    const map = timers.current;
    return () => map.forEach((t) => clearTimeout(t));
  }, []);

  return (
    <Ctx.Provider value={show}>
      {children}
      <div
        aria-live="polite"
        onPointerEnter={pause}
        onPointerLeave={resume}
        onFocus={pause}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) resume(e);
        }}
        className="pointer-events-none fixed inset-x-0 bottom-6 z-50 flex flex-col items-center gap-2 px-4"
      >
        {items.map((t) => (
          <div
            key={t.id}
            className="bg-inner border-border-strong pointer-events-auto flex items-center gap-4 rounded-full border px-5 py-2.5 text-[13px] shadow-[0_12px_32px_rgba(0,0,0,.5)]"
          >
            <span className={t.tone === "error" ? "text-accent" : undefined}>{t.text}</span>
            {t.action && (
              <button
                type="button"
                className="text-text cursor-pointer text-[13px] font-medium underline underline-offset-4"
                onClick={() => {
                  t.action!.onClick();
                  dismiss(t.id);
                }}
              >
                {t.action.label}
              </button>
            )}
            <button
              type="button"
              aria-label="Dismiss"
              className="text-muted hover:text-text focus-visible:outline-accent -mr-2 inline-flex size-6 cursor-pointer items-center justify-center rounded-full focus-visible:outline-2"
              onClick={() => dismiss(t.id)}
            >
              <X size={14} aria-hidden />
            </button>
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}

export const useToast = () => useContext(Ctx);
