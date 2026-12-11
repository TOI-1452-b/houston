"use client";
// Actions on the "Linked item" card (`/news?item=…`, opened from ⌘K, the tile or MCP links):
// the same Make task / Dismiss / Save to Reading as the urgent rows and the feed.
import { useState, useTransition } from "react";
import Link from "next/link";
import { PillButton } from "@/components/ui/primitives";
import { dismissAction, restoreAction } from "@/app/(app)/news/actions";
import type { FeedRow } from "@/app/(app)/news/format";
import { SaveToReading } from "./Feed";
import { MakeTaskDialog } from "./UrgentList";

export function LinkedItemActions({
  item,
  dismissed,
  projects,
}: {
  item: FeedRow;
  dismissed: boolean;
  projects: { id: number; name: string }[];
}) {
  const [task, setTask] = useState(false);
  const [created, setCreated] = useState<string | null>(null);
  const [pending, start] = useTransition();

  return (
    <div className="flex flex-wrap items-center gap-2 pt-1">
      <PillButton size="sm" type="button" onClick={() => setTask(true)}>
        Make task
      </PillButton>
      <PillButton
        size="sm"
        type="button"
        variant="ghost"
        disabled={pending}
        onClick={() => start(async () => void (dismissed ? await restoreAction(item.id) : await dismissAction(item.id)))}
      >
        {dismissed ? "Restore" : "Dismiss"}
      </PillButton>
      {item.readingCandidate && <SaveToReading itemId={item.id} bookId={item.bookId} />}
      {created && (
        <Link href={created} role="status" className="text-text-soft text-[13px] underline-offset-2 hover:underline">
          Task created, open it
        </Link>
      )}
      {task && (
        <MakeTaskDialog
          item={item}
          projects={projects}
          onClose={() => setTask(false)}
          onDone={(href) => {
            setTask(false);
            setCreated(href);
          }}
        />
      )}
    </div>
  );
}
