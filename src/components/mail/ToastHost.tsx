"use client";
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import type { Toast } from "./events";

/** Bottom toast (Undo send, errors). Listens to `mail:toast`. */
export function ToastHost() {
  const [t, setT] = useState<(Toast & { id: number }) | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<Toast>).detail;
      const id = Date.now();
      setT({ ...d, id });
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setT((cur) => (cur?.id === id ? null : cur)), d.ms ?? 5000);
    };
    window.addEventListener("mail:toast", on);
    return () => window.removeEventListener("mail:toast", on);
  }, []);

  if (!t) return null;
  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 bottom-6 z-50 flex justify-center px-4"
    >
      <div
        className={cn(
          "pointer-events-auto flex items-center gap-4 rounded-full border px-5 py-3 text-sm shadow-[0_8px_32px_rgba(0,0,0,.5)]",
          t.error
            ? "text-accent border-[rgba(240,138,110,.3)] bg-[#241815]"
            : "bg-inner border-border-strong text-text",
        )}
      >
        <span>{t.text}</span>
        {t.action && (
          <button
            type="button"
            className="text-text cursor-pointer text-[13px] font-medium underline-offset-4 hover:underline"
            onClick={() => {
              t.action!.run();
              setT(null);
            }}
          >
            {t.action.label}
          </button>
        )}
        <button
          type="button"
          aria-label="Dismiss"
          className="text-muted hover:text-text cursor-pointer"
          onClick={() => setT(null)}
        >
          ×
        </button>
      </div>
    </div>
  );
}
