// Time formatting shared by server and client (same tz on both → no hydration mismatch).

function parts(d: Date, tz: string) {
  const f = new Intl.DateTimeFormat("en-GB", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" });
  return f.format(d);
}

export function dayKey(iso: string | Date, tz: string) {
  return parts(new Date(iso), tz);
}

/** 08:51 today, "Yesterday", weekday within 6 days, else "12 Nov" (or "12 Nov 2025"). */
export function shortTime(iso: string | Date, tz: string, now = new Date()): string {
  const d = new Date(iso);
  const day = parts(d, tz);
  if (day === parts(now, tz)) return new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit" }).format(d);
  const y = new Date(now.getTime() - 86_400_000);
  if (day === parts(y, tz)) return "Yesterday";
  const diff = (now.getTime() - d.getTime()) / 86_400_000;
  if (diff < 6.5 && diff > 0) return new Intl.DateTimeFormat("en-GB", { timeZone: tz, weekday: "short" }).format(d);
  const sameYear = new Intl.DateTimeFormat("en-GB", { timeZone: tz, year: "numeric" }).format(d) === new Intl.DateTimeFormat("en-GB", { timeZone: tz, year: "numeric" }).format(now);
  return new Intl.DateTimeFormat("en-GB", { timeZone: tz, day: "numeric", month: "short", ...(sameYear ? {} : { year: "numeric" }) }).format(d);
}

/** "Mon 09:12" / "Today 08:51". */
export function stampTime(iso: string | Date, tz: string, now = new Date()): string {
  const d = new Date(iso);
  const time = new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit" }).format(d);
  const s = shortTime(d, tz, now);
  if (s.includes(":")) return `Today ${time}`;
  return `${s} ${time}`;
}

/** "2 h", "3 d", "15 min". */
export function since(iso: string | Date, now = new Date()): string {
  const min = Math.max(0, Math.round((now.getTime() - new Date(iso).getTime()) / 60000));
  if (min < 60) return `${min} min`;
  const h = Math.round(min / 60);
  if (h < 48) return `${h} h`;
  return `${Math.round(h / 24)} d`;
}

export function fileSize(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function initialsOf(name: string): string {
  const parts = name.replace(/[^\p{L}\p{N} ]/gu, " ").trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  return (parts[0] ?? "?").slice(0, 2).toUpperCase();
}
