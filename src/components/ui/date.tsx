"use client";
import { createContext, useCallback, useContext } from "react";
import { DEFAULT_DATE_PREFS, formatDate, formatTime, type DatePrefs, type FormatDateOptions } from "@/lib/format-date";

/* Date prefs for client components (VITA-140). Shell provides them from Settings › Profile. */

const Ctx = createContext<DatePrefs>(DEFAULT_DATE_PREFS);

export function DatePrefsProvider({ prefs, children }: { prefs: DatePrefs; children: React.ReactNode }) {
  return <Ctx.Provider value={prefs}>{children}</Ctx.Provider>;
}

export function useDatePrefs(): DatePrefs {
  return useContext(Ctx);
}

/** `const fmt = useFormatDate(); fmt(note.updatedAt, { time: true })` */
export function useFormatDate() {
  const prefs = useContext(Ctx);
  return useCallback(
    (d: Date | string | number | null | undefined, opts?: FormatDateOptions) => formatDate(d, prefs, opts),
    [prefs],
  );
}

export function useFormatTime() {
  const prefs = useContext(Ctx);
  return useCallback((d: Date | string | number | null | undefined) => formatTime(d, prefs), [prefs]);
}

/** `<DateText value={…} />` renders a `<time>` in the user's format (mono: dates are data, ux-rules 3.2). */
export function DateText({
  value,
  className,
  ...opts
}: { value: Date | string | number | null | undefined; className?: string } & FormatDateOptions) {
  const prefs = useContext(Ctx);
  if (value == null || value === "") return null;
  const iso =
    value instanceof Date ? value.toISOString() : typeof value === "number" ? new Date(value).toISOString() : value;
  return (
    <time dateTime={iso} className={className ?? "num font-mono"}>
      {formatDate(value, prefs, opts)}
    </time>
  );
}
