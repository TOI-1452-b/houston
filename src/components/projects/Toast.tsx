"use client";
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";

type ToastInput = { text: string; action?: { label: string; onClick: () => void }; tone?: "neutral" | "error"; duration?: number };
type ToastItem = ToastInput & { id: number };

const Ctx = createContext<(t: ToastInput) => void>(() => {});

/** Undo toasts ("Moved to Done · Undo"). Bottom center, polite live region. */
export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const seq = useRef(0);
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>());

  const dismiss = useCallback((id: number) => {
    setItems((xs) => xs.filter((x) => x.id !== id));
    clearTimeout(timers.current.get(id));
    timers.current.delete(id);
  }, []);

  const show = useCallback(
    (t: ToastInput) => {
      const id = ++seq.current;
      setItems((xs) => [...xs.slice(-2), { ...t, id }]);
      timers.current.set(
        id,
        setTimeout(() => dismiss(id), t.duration ?? (t.action ? 6000 : 3500)),
      );
    },
    [dismiss],
  );

  useEffect(() => {
    const map = timers.current;
    return () => map.forEach((t) => clearTimeout(t));
  }, []);

  return (
    <Ctx.Provider value={show}>
      {children}
      <div
        aria-live="polite"
        className="pointer-events-none fixed inset-x-0 bottom-6 z-50 flex flex-col items-center gap-2 px-4"
      >
        {items.map((t) => (
          <div
            key={t.id}
            role="status"
            className="bg-inner border-border-strong pointer-events-auto flex items-center gap-4 rounded-full border px-5 py-2.5 text-[13px] shadow-[0_12px_32px_rgba(0,0,0,.5)]"
          >
            <span className={t.tone === "error" ? "text-accent" : undefined}>{t.text}</span>
            {t.action && (
              <button
                className="text-text cursor-pointer font-mono text-[11px] tracking-[0.1em] uppercase underline-offset-4 hover:underline"
                onClick={() => {
                  t.action!.onClick();
                  dismiss(t.id);
                }}
              >
                {t.action.label}
              </button>
            )}
            <button aria-label="Dismiss" className="text-muted hover:text-text cursor-pointer" onClick={() => dismiss(t.id)}>
              ×
            </button>
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}

export const useToast = () => useContext(Ctx);
