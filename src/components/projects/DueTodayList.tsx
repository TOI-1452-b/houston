"use client";
import { useOptimistic, useTransition } from "react";
import Link from "next/link";
import { ScrollArea } from "@/components/ui/layout";
import { EmptyState } from "@/components/ui/primitives";
import { completeTaskAction } from "@/app/(app)/projects/actions";
import { cn } from "@/lib/cn";
import { useToast } from "./Toast";

export type DueRow = {
  id: number;
  title: string;
  projectName: string | null;
  href: string;
  timeLabel: string;
  overdue: boolean;
};

/** "Due today" card body: checkbox rows; ticking marks done with a short undo. */
export function DueTodayList({ rows }: { rows: DueRow[] }) {
  const [done, setDone] = useOptimistic<Set<number>, { id: number; done: boolean }>(new Set(), (s, a) => {
    const n = new Set(s);
    if (a.done) n.add(a.id);
    else n.delete(a.id);
    return n;
  });
  const [, start] = useTransition();
  const toast = useToast();

  const toggle = (row: DueRow, value: boolean) =>
    start(async () => {
      setDone({ id: row.id, done: value });
      const res = await completeTaskAction(row.id, value);
      if (!res.ok) return toast({ text: res.error, tone: "error" });
      const prev = res.data.prev ?? undefined;
      if (value)
        toast({
          text: `"${row.title}" done`,
          action: { label: "Undo", onClick: () => start(async () => void (await completeTaskAction(row.id, false, prev))) },
        });
    });

  if (!rows.length) return <EmptyState text="Nothing due today." />;
  return (
    <ScrollArea maxHeight={280} label="Tasks due today">
      <ul className="m-0 list-none p-0">
        {rows.map((r) => {
          const isDone = done.has(r.id);
          return (
            <li key={r.id} className="border-line flex items-center gap-4 border-t py-4">
              <input
                type="checkbox"
                checked={isDone}
                onChange={(e) => toggle(r, e.target.checked)}
                aria-label={`Mark "${r.title}" done`}
                className="h-4 w-4 shrink-0 cursor-pointer accent-[#EDEBE6]"
              />
              <Link
                href={r.href}
                className={cn("min-w-0 flex-1 truncate no-underline hover:underline", isDone ? "text-muted line-through" : "text-text")}
              >
                {r.title}
              </Link>
              {r.projectName && <span className="lbl hidden truncate sm:inline">{r.projectName}</span>}
              <span className={cn("w-[72px] shrink-0 text-right font-mono text-[12px]", r.overdue ? "text-accent" : "text-muted")}>
                {r.timeLabel}
              </span>
            </li>
          );
        })}
      </ul>
    </ScrollArea>
  );
}
