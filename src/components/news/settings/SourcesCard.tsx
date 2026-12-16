"use client";
import { useState, useTransition } from "react";
import { Pause, Play, Plus, Trash2 } from "lucide-react";
import { ScrollArea } from "@/components/ui/layout";
import { useLoadMore } from "@/components/ui/LoadMoreList";
import { Card, EmptyState, PillButton, fieldClass } from "@/components/ui/primitives";
import { TileTitle } from "@/components/ui/tile";
import { cn } from "@/lib/cn";
import { addSourceAction, deleteSourceAction, setSourceActiveAction } from "@/server/news/settings-actions";

type Source = {
  id: number;
  name: string;
  url: string;
  category: string;
  intervalLabel: string;
  active: boolean;
  lastError: string | null;
};

type Category = "tech" | "yc" | "world" | "research";
const CAT_LABEL: Record<string, string> = { tech: "Tech", yc: "Y Combinator", world: "World", research: "Research" };
const INTERVALS = [
  { v: 15, l: "15 min" },
  { v: 30, l: "30 min" },
  { v: 60, l: "1 h" },
  { v: 180, l: "3 h" },
  { v: 1440, l: "Daily" },
];

export function SourcesCard({ sources, className }: { sources: Source[]; className?: string }) {
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState<{ url: string; category: Category; intervalMinutes: number }>({ url: "", category: "tech", intervalMinutes: 30 });
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<number | null>(null);
  const [pending, start] = useTransition();
  const page = useLoadMore(sources, 20);

  const add = () =>
    start(async () => {
      setError(null);
      const res = await addSourceAction(form);
      if (!res.ok) return setError(res.error);
      setAdding(false);
      setForm({ url: "", category: "tech", intervalMinutes: 30 });
    });

  return (
    <Card id="news-sources" aria-label="Sources" className={cn("min-h-0 flex-1 scroll-mt-6", className)}>
      <div className="flex shrink-0 items-center justify-between pb-2.5">
        <TileTitle>Sources</TileTitle>
        <PillButton size="sm" type="button" onClick={() => setAdding((a) => !a)} aria-expanded={adding}>
          {adding ? (
            "Cancel"
          ) : (
            <>
              <Plus size={14} aria-hidden /> Add feed
            </>
          )}
        </PillButton>
      </div>

      {adding && (
        <form
          className="bg-inner border-line rounded-inner mb-3 flex shrink-0 flex-col gap-2 border p-3"
          onSubmit={(e) => {
            e.preventDefault();
            add();
          }}
        >
          <input
            autoFocus
            required
            type="url"
            aria-label="Feed URL"
            placeholder="https://example.com/feed.xml"
            value={form.url}
            onChange={(e) => setForm({ ...form, url: e.target.value })}
            className={fieldClass}
          />
          <div className="flex gap-2">
            <select
              aria-label="Category"
              value={form.category}
              onChange={(e) => setForm({ ...form, category: e.target.value as Category })}
              className={fieldClass}
            >
              {Object.entries(CAT_LABEL).map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
            <select
              aria-label="Fetch interval"
              value={form.intervalMinutes}
              onChange={(e) => setForm({ ...form, intervalMinutes: Number(e.target.value) })}
              className={fieldClass}
            >
              {INTERVALS.map((i) => (
                <option key={i.v} value={i.v}>
                  {i.l}
                </option>
              ))}
            </select>
            <PillButton type="submit" variant="primary" size="sm" disabled={pending}>
              {pending ? "Checking…" : "Add"}
            </PillButton>
          </div>
          {error && <span className="text-bad text-xs">{error}</span>}
          {!error && <span className="text-faint text-xs">The feed is fetched once to check it before saving.</span>}
        </form>
      )}

      {sources.length === 0 ? (
        <EmptyState
          text="No sources yet. Add an RSS feed to fill News."
          action={
            <PillButton size="sm" onClick={() => setAdding(true)}>
              + Add feed
            </PillButton>
          }
        />
      ) : (
        <ScrollArea maxHeight={300} label="Sources" className="min-h-[120px] flex-[1_1_auto] pb-5">
          {page.visible.map((s) => (
            <div key={s.id} className="border-line group flex items-center justify-between gap-3 border-t py-2.5">
              <span
                className={cn("min-w-0 truncate", !s.active && "text-faint")}
                title={s.lastError ? `Last error: ${s.lastError}` : s.url}
              >
                {s.name}
                {!s.active && <span className="text-faint ml-2 text-xs">Paused</span>}
                {s.lastError && s.active && <span className="text-bad ml-2 text-xs">Fetch failed</span>}
              </span>
              <span className="flex shrink-0 items-center gap-1">
                {confirmDelete === s.id ? (
                  <>
                    <PillButton
                      size="sm"
                      variant="danger"
                      onClick={() => start(async () => void (await deleteSourceAction(s.id)))}
                    >
                      Delete
                    </PillButton>
                    <PillButton size="sm" variant="ghost" onClick={() => setConfirmDelete(null)}>
                      Keep
                    </PillButton>
                  </>
                ) : (
                  <>
                    <span className="text-muted text-xs whitespace-nowrap">
                      {CAT_LABEL[s.category] ?? s.category}, {s.intervalLabel}
                    </span>
                    <button
                      type="button"
                      aria-label={s.active ? `Pause ${s.name}` : `Resume ${s.name}`}
                      onClick={() => start(async () => void (await setSourceActiveAction(s.id, !s.active)))}
                      className="text-faint hover:text-text hover:bg-card-hover rounded-inner grid h-8 w-8 cursor-pointer place-items-center opacity-60 transition-[background-color,color,opacity] duration-150 group-hover:opacity-100 focus-visible:opacity-100"
                    >
                      {s.active ? <Pause size={13} aria-hidden /> : <Play size={13} aria-hidden />}
                    </button>
                    <button
                      type="button"
                      aria-label={`Delete ${s.name}`}
                      onClick={() => setConfirmDelete(s.id)}
                      className="text-faint hover:text-bad hover:bg-card-hover rounded-inner grid h-8 w-8 cursor-pointer place-items-center opacity-60 transition-[background-color,color,opacity] duration-150 group-hover:opacity-100 focus-visible:opacity-100"
                    >
                      <Trash2 size={13} aria-hidden />
                    </button>
                  </>
                )}
              </span>
            </div>
          ))}
          {page.more}
        </ScrollArea>
      )}
    </Card>
  );
}
