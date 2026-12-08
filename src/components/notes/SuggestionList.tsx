"use client";
import { forwardRef, useImperativeHandle, useState } from "react";

export type SuggestionItem = { id: string; title: string; hint?: string; disabled?: boolean };
export type SuggestionListHandle = { onKeyDown: (e: KeyboardEvent) => boolean };

type Props = { items: SuggestionItem[]; command: (item: SuggestionItem) => void };

/** Popup list for "/" and "@" menus. Arrow keys, Enter, Tab; Esc handled by the caller. */
export const SuggestionList = forwardRef<SuggestionListHandle, Props>(function SuggestionList({ items, command }, ref) {
  const [state, setState] = useState({ items, index: 0 });
  // Reset the highlight when the result set changes (render-time state adjustment).
  const index = state.items === items ? state.index : 0;
  if (state.items !== items) setState({ items, index: 0 });
  const enabled = items.filter((i) => !i.disabled);
  const setIndex = (i: number) => setState({ items, index: i });

  const pick = (i: number) => {
    const it = enabled[i];
    if (it) command(it);
  };

  useImperativeHandle(ref, () => ({
    onKeyDown: (e) => {
      if (!enabled.length) return false;
      if (e.key === "ArrowDown") {
        setIndex((index + 1) % enabled.length);
        return true;
      }
      if (e.key === "ArrowUp") {
        setIndex((index - 1 + enabled.length) % enabled.length);
        return true;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        pick(index);
        return true;
      }
      return false;
    },
  }));

  if (!items.length) return null;
  return (
    <div className="notes-menu" role="listbox" aria-label="Insert">
      {items.map((it) => {
        const i = enabled.indexOf(it);
        return it.disabled ? (
          <div key={it.id} className="text-muted px-2.5 py-1.5">
            {it.title}
          </div>
        ) : (
          <button
            key={it.id}
            type="button"
            role="option"
            aria-selected={i === index}
            className="notes-menu-item"
            onMouseEnter={() => setIndex(i)}
            onMouseDown={(e) => {
              e.preventDefault();
              pick(i);
            }}
          >
            <span className="min-w-0 flex-1 truncate">{it.title}</span>
            {it.hint && <span className="text-faint shrink-0 font-mono text-[10px]">{it.hint}</span>}
          </button>
        );
      })}
    </div>
  );
});
