"use client";
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { X } from "lucide-react";

type ToastInput = { text: string; action?: { label: string; onClick: () => void }; tone?: "neutral" | "error"; duration?: number };
type ToastItem = ToastInput & { id: number };

const Ctx = createContext<(t: ToastInput) => void>(() => {});

/** Toasts with an optional action ("Moved to Done", Undo). Bottom center, polite live region. */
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
