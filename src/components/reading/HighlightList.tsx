"use client";
import Link from "next/link";
import { useTransition } from "react";
import { ScrollArea } from "@/components/ui/layout";
import { LoadMoreList } from "@/components/ui/LoadMoreList";
import { deleteHighlightAction } from "@/app/(app)/reading/actions";

export function HighlightList({ bookId, items }: { bookId: number; items: { id: number; page: number; text: string }[] }) {
  const [pending, start] = useTransition();
  if (!items.length) return <p className="text-muted text-sm">Select text in the reader and choose “Save highlight”.</p>;
  return (
    <ScrollArea maxHeight={240} label="Highlights">
      <LoadMoreList
        className={pending ? "opacity-60" : ""}
        items={items.map((h) => (
          <li key={h.id} className="border-line group flex flex-col gap-1 border-t py-3">
            <span className="line-clamp-4 text-[13px] leading-snug">{h.text}</span>
            <span className="flex items-center justify-between">
              <Link href={`/reading?book=${bookId}&page=${h.page}`} className="text-muted hover:text-text text-xs no-underline hover:underline">
                Page <span className="num">{h.page}</span>
              </Link>
              <button
                aria-label="Delete highlight"
                onClick={() => start(async () => void (await deleteHighlightAction(h.id)))}
                className="text-muted hover:text-bad rounded-chip text-xs opacity-0 transition-opacity group-hover:opacity-100 focus:opacity-100"
              >
                Delete
              </button>
            </span>
          </li>
        ))}
      />
    </ScrollArea>
  );
}
