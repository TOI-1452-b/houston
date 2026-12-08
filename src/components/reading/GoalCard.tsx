"use client";
// Goal: "Finish by" date or pages per week / month (VITA-101), with pages per day needed and ahead/behind.
import { useState, useTransition } from "react";
import { fieldClass, PillButton } from "@/components/ui/primitives";
import { clearGoalAction, saveGoal } from "@/app/(app)/reading/actions";

type Goal = { mode: "date" | "week" | "month"; finishBy: string | null; pagesPerPeriod: number | null; neededPerDay: number; delta: number; label: string } | null;

export function GoalCard({ bookId, goal, defaultDate }: { bookId: number; goal: Goal; defaultDate: string }) {
  const [mode, setMode] = useState<"date" | "week" | "month">(goal?.mode ?? "date");
  const [date, setDate] = useState(goal?.finishBy ?? defaultDate);
  const [num, setNum] = useState(String(goal?.pagesPerPeriod ?? 70));
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const dirty = !goal || goal.mode !== mode || (mode === "date" ? goal.finishBy !== date : String(goal.pagesPerPeriod) !== num);

  const save = () =>
    start(async () => {
      const r = await saveGoal(bookId, mode, mode === "date" ? date : num);
      setError(r.ok ? null : r.error);
    });

  const tone = !goal ? "" : goal.delta < 0 ? "text-accent" : "text-ok";
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <span className="lbl text-text">Reading goal</span>
      <label className="flex flex-col gap-1">
        <span className="lbl">Period</span>
        <select className={fieldClass} value={mode} onChange={(e) => setMode(e.target.value as typeof mode)}>
          <option value="date">Until date</option>
          <option value="week">Pages per week</option>
          <option value="month">Pages per month</option>
        </select>
      </label>
      {mode === "date" ? (
        <label className="flex flex-col gap-1">
          <span className="lbl">Finish by</span>
          <input className={fieldClass} type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
        </label>
      ) : (
        <label className="flex flex-col gap-1">
          <span className="lbl">Pages per {mode}</span>
          <input className={fieldClass} type="number" min={1} max={5000} value={num} onChange={(e) => setNum(e.target.value)} required />
        </label>
      )}
      {(dirty || error) && (
        <div className="flex items-center gap-2">
          <PillButton size="sm" type="submit" disabled={pending}>
            {pending ? "Saving…" : goal ? "Update goal" : "Set goal"}
          </PillButton>
          {error && <span className="text-accent text-xs">{error}</span>}
        </div>
      )}
      {goal && (
        <>
          <div className="flex items-baseline justify-between">
            <span className="lbl">Needed per day</span>
            <span className="font-mono text-xs">{goal.neededPerDay} pages</span>
          </div>
          <div className="flex items-baseline justify-between">
            <span className="lbl">{goal.delta < 0 ? "Behind" : "On track"}</span>
            <span className={`font-mono text-xs ${tone}`}>{goal.label}</span>
          </div>
          <button
            type="button"
            onClick={() => start(async () => void (await clearGoalAction(bookId)))}
            className="text-muted hover:text-text self-start font-mono text-[11px] tracking-[0.08em] uppercase"
          >
            Clear goal
          </button>
        </>
      )}
    </form>
  );
}
