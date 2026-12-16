"use client";
// Goal: "Finish by" date or pages per week / month (VITA-101), with pages per day needed and ahead/behind.
// A finished book has no goal to chase: the panel says so and offers to pin the next book (VITA-148).
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { fieldClass, PillButton } from "@/components/ui/primitives";
import { Segmented } from "@/components/ui/controls";
import { useFormatDate } from "@/components/ui/date";
import { clearGoalAction, saveGoal, togglePin } from "@/app/(app)/reading/actions";
import type { GoalStatus } from "@/server/reading/books";

type Mode = "date" | "week" | "month";

export function GoalCard({
  bookId,
  goal,
  defaultDate,
  finished,
  pinned,
  next,
}: {
  bookId: number;
  goal: GoalStatus | null;
  defaultDate: string;
  finished: boolean;
  pinned: boolean;
  next: { id: number; title: string } | null;
}) {
  if (finished) return <Finished pinned={pinned} next={next} />;
  return <GoalForm bookId={bookId} goal={goal} defaultDate={defaultDate} />;
}

function Finished({ pinned, next }: { pinned: boolean; next: { id: number; title: string } | null }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <section aria-labelledby="goal-h" className="flex flex-col gap-3">
      <h2 id="goal-h" className="lbl text-text m-0">
        Reading goal
      </h2>
      <p className="m-0 text-sm">You finished this book. No goal needed.</p>
      {next ? (
        <div className="flex flex-col items-start gap-2">
          <span className="text-muted text-[13px]">{pinned ? "Pin the next book to track it on the overview." : "Up next in your library:"}</span>
          <PillButton
            size="sm"
            variant="primary"
            disabled={pending}
            title={next.title}
            className="max-w-full"
            onClick={() =>
              start(async () => {
                const r = await togglePin(next.id, true);
                if (!r.ok) return setError(r.error);
                router.push(`/reading?book=${next.id}`);
              })
            }
          >
            <span className="truncate">{pending ? "Pinning…" : `Pin ${next.title}`}</span>
          </PillButton>
          {error && <span className="text-bad text-xs">{error}</span>}
        </div>
      ) : (
        <span className="text-muted text-[13px]">Upload a PDF to start your next book.</span>
      )}
    </section>
  );
}

function GoalForm({ bookId, goal, defaultDate }: { bookId: number; goal: GoalStatus | null; defaultDate: string }) {
  const fmtDate = useFormatDate();
  const [mode, setMode] = useState<Mode>(goal?.mode ?? "date");
  const [date, setDate] = useState(goal?.finishBy ?? defaultDate);
  const [num, setNum] = useState(String(goal?.pagesPerPeriod ?? 70));
  const [error, setError] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [pending, start] = useTransition();
  const dirty = !goal || goal.mode !== mode || (mode === "date" ? goal.finishBy !== date : String(goal.pagesPerPeriod) !== num);

  const save = () =>
    start(async () => {
      const r = await saveGoal(bookId, mode, mode === "date" ? date : num);
      setError(r.ok ? null : r.error);
    });

  const status = goal ? STATUS[goal.status] : null;
  const pace = !goal
    ? null
    : goal.mode === "date"
      ? `Compared with an even pace until ${fmtDate(goal.finishBy)}`
      : `Compared with ${goal.pagesPerPeriod} pages a ${goal.mode}`;

  return (
    <form
      aria-labelledby="goal-h"
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <h2 id="goal-h" className="lbl text-text m-0">
        Reading goal
      </h2>
      <Segmented<Mode>
        size="sm"
        label="Goal type"
        value={mode}
        onChange={setMode}
        options={[
          { value: "date", label: "Finish by" },
          { value: "week", label: "Per week" },
          { value: "month", label: "Per month" },
        ]}
      />
      {mode === "date" ? (
        <label className="flex flex-col gap-1">
          <span className="lbl">Finish by</span>
          <input className={fieldClass} type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
        </label>
      ) : (
        <label className="flex flex-col gap-1">
          <span className="lbl">Pages per {mode}</span>
          <input className={fieldClass} type="number" inputMode="numeric" min={1} max={5000} value={num} onChange={(e) => setNum(e.target.value)} required />
        </label>
      )}
      {(dirty || error) && (
        <div className="flex items-center gap-2">
          <PillButton size="sm" type="submit" disabled={pending}>
            {pending ? "Saving…" : goal ? "Update goal" : "Set goal"}
          </PillButton>
          {error && (
            <span role="alert" className="text-bad text-xs">
              {error}
            </span>
          )}
        </div>
      )}
      {goal && status && (
        <div className="bg-inner border-line rounded-inner flex flex-col gap-2 border p-4">
          <div className="flex items-baseline justify-between gap-3">
            <span className="lbl">Needed per day</span>
            <span className="num text-sm">
              {fmtPages(goal.neededPerDay)} {goal.neededPerDay === 1 ? "page" : "pages"}
            </span>
          </div>
          <div className="flex items-baseline justify-between gap-3">
            <span className="lbl">Status</span>
            <span className={`text-sm ${status.tone}`}>{status.text(goal)}</span>
          </div>
          <p className="text-muted m-0 text-xs leading-snug">{pace}</p>
        </div>
      )}
      {goal &&
        (confirmClear ? (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[13px]">Clear this goal?</span>
            <PillButton
              size="sm"
              variant="danger"
              disabled={pending}
              onClick={() =>
                start(async () => {
                  const r = await clearGoalAction(bookId);
                  if (!r.ok) setError(r.error);
                  setConfirmClear(false);
                })
              }
            >
              {pending ? "Clearing…" : "Clear goal"}
            </PillButton>
            <PillButton size="sm" variant="ghost" onClick={() => setConfirmClear(false)}>
              Keep
            </PillButton>
          </div>
        ) : (
          <PillButton size="sm" variant="ghost" className="-ml-3 self-start" onClick={() => setConfirmClear(true)}>
            Clear goal
          </PillButton>
        ))}
    </form>
  );
}

const STATUS: Record<GoalStatus["status"], { tone: string; text: (g: GoalStatus) => string }> = {
  ahead: { tone: "text-ok", text: (g) => `${g.delta} ${g.delta === 1 ? "page" : "pages"} ahead` },
  "on track": { tone: "text-ok", text: () => "On track" },
  behind: { tone: "text-accent-text", text: (g) => `${-g.delta} ${g.delta === -1 ? "page" : "pages"} behind` },
  finished: { tone: "text-muted", text: () => "Finished" },
};

function fmtPages(n: number) {
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}
