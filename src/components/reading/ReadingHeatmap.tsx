// Pages read per day, last 28 days (VITA-101), with a legend and a value per day on hover (VITA-148).
// Four token steps (line → text) so it reads in dark and light; levels are relative to the best day in the window.
import { formatDate, type DatePrefs } from "@/lib/format-date";

const LEVELS = ["var(--color-line)", "var(--color-border-strong)", "var(--color-muted)", "var(--color-text)"];

export function ReadingHeatmap({ days, prefs }: { days: { date: string; pages: number }[]; prefs: DatePrefs }) {
  const max = Math.max(1, ...days.map((d) => d.pages));
  const total = days.reduce((n, d) => n + d.pages, 0);
  const active = days.filter((d) => d.pages > 0).length;
  const level = (v: number) => (v <= 0 ? 0 : Math.min(3, Math.ceil((v / max) * 3)));
  // Legend: the page range each shade stands for, from the same thresholds as the cells
  // (levels no value can reach are left out).
  const ranges = new Map<number, [number, number]>();
  for (let v = 1; v <= max; v++) {
    const l = level(v);
    const r = ranges.get(l);
    ranges.set(l, r ? [r[0], v] : [v, v]);
  }
  const legend = [
    { c: LEVELS[0], t: "0" },
    ...[...ranges].map(([l, [a, b]]) => ({ c: LEVELS[l], t: a === b ? `${a}` : `${a}–${b}` })),
  ];

  return (
    <figure className="m-0 flex flex-col gap-2">
      <figcaption className="flex items-baseline justify-between gap-3">
        <span className="lbl">Pages read, last 28 days</span>
        <span className="num text-muted font-mono text-xs">
          {total} {total === 1 ? "page" : "pages"}
        </span>
      </figcaption>
      <ol
        className="m-0 grid list-none grid-cols-7 gap-1 p-0"
        aria-label={`Pages read per day: ${total} pages on ${active} of 28 days`}
      >
        {days.map((d) => {
          const label = `${formatDate(d.date, prefs, { weekday: true })}: ${d.pages} ${d.pages === 1 ? "page" : "pages"}`;
          return (
            <li
              key={d.date}
              className="rounded-chip h-4"
              style={{ background: LEVELS[level(d.pages)] }}
              title={label}
              aria-label={label}
            />
          );
        })}
      </ol>
      <div className="text-muted flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px]" aria-hidden="true">
        {legend.map((l) => (
          <span key={l.t} className="inline-flex items-center gap-1.5">
            <span
              className="rounded-chip inline-block h-2.5 w-2.5"
              style={{ background: l.c }}
            />
            <span className="num">{l.t}</span>
          </span>
        ))}
        <span>pages a day</span>
      </div>
    </figure>
  );
}
