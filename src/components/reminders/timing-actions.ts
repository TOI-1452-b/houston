"use client";
// Done and Snooze with Undo, shared by the list (checkbox) and the editor (buttons). The toast
// says what happened ("Snoozed until tomorrow 09:00") and Undo restores the timing from before.
import { useCallback } from "react";
import { useRouter } from "next/navigation";
import { completeAction, snoozeAction, undoTimingAction, type TimingResult } from "@/app/(app)/reminders/actions";
import { useDatePrefs, useFormatDate } from "@/components/ui/date";
import { addDays, fmtDateInput, fmtTime, zonedParts } from "@/server/reminders/lib/time";
import { showNotice } from "./undo-delete";

type SnoozeSpec = Parameters<typeof snoozeAction>[1];
type Res = { ok: true; data?: TimingResult } | { ok: false; error: string };

/** "today 18:00", "tomorrow 09:00", "Fri 18.12. 09:00". */
export function useWhenText() {
  const fmt = useFormatDate();
  const tz = useDatePrefs().timeZone;
  return useCallback(
    (iso: string) => {
      const at = new Date(iso);
      const day = fmtDateInput(at, tz);
      const n = zonedParts(new Date(), tz);
      const t = addDays(n.y, n.m, n.d, 1);
      const today = `${n.y}-${String(n.m).padStart(2, "0")}-${String(n.d).padStart(2, "0")}`;
      const tomorrow = `${t.y}-${String(t.m).padStart(2, "0")}-${String(t.d).padStart(2, "0")}`;
      const time = fmtTime(at, tz);
      if (day === today) return `today ${time}`;
      if (day === tomorrow) return `tomorrow ${time}`;
      return fmt(at, { weekday: true, time: true });
    },
    [fmt, tz],
  );
}

export function useTimingActions() {
  const router = useRouter();
  const when = useWhenText();

  const finish = useCallback(
    (id: number, res: Res, text: (d: TimingResult) => string): string | null => {
      if (!res.ok) return res.error;
      const d = res.data!;
      showNotice(text(d), async () => {
        const u = await undoTimingAction(id, d.before);
        if (!u.ok) showNotice(`Couldn't undo: ${u.error}`);
        router.refresh();
      });
      router.refresh();
      return null;
    },
    [router],
  );

  /** Returns an error message, or null when it worked. */
  const complete = useCallback(
    async (id: number, title: string): Promise<string | null> =>
      finish(id, await completeAction(id), (d) =>
        d.done || !d.dueAt ? `Done: ${title}` : `Done. Next time is ${when(d.dueAt)}`,
      ),
    [finish, when],
  );

  const snooze = useCallback(
    async (id: number, spec: SnoozeSpec): Promise<string | null> =>
      finish(id, await snoozeAction(id, spec), (d) => (d.dueAt ? `Snoozed until ${when(d.dueAt)}` : "Snoozed")),
    [finish, when],
  );

  return { complete, snooze };
}
