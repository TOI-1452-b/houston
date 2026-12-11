"use client";
// "?" overview of every shortcut: this page's own keys first, then each module's (docs/shortcuts.md).
import { useEffect, useMemo, useRef, useState } from "react";
import { Search } from "lucide-react";
import { activeActions, pageKeysFor } from "@/lib/shortcuts/registry";
import { rank } from "@/lib/shortcuts/fuzzy";
import type { Step } from "@/lib/shortcuts/keys";
import { Keys } from "@/components/ui/kbd";
import { useKeysById } from "./store";

type Row = { key: string; label: string; keys: Step[] };

export function CheatSheet({ active, pathname, onClose, onCustomize }: { active: Set<string>; pathname: string; onClose: () => void; onCustomize: () => void }) {
  const keysById = useKeysById();
  const [q, setQ] = useState("");
  const dialog = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const els = [document.body, document.getElementById("content")].filter(Boolean) as HTMLElement[];
    const prev = els.map((el) => el.style.overflow);
    els.forEach((el) => (el.style.overflow = "hidden"));
    return () => {
      els.forEach((el, i) => (el.style.overflow = prev[i]));
      before?.focus?.();
    };
  }, []);

  const blocks = useMemo(() => {
    const out: { title: string; rows: Row[] }[] = [];
    const page = pageKeysFor(pathname).filter((p) => p.path !== "*");
    if (page.length) out.push({ title: `On this page (${page[0].page})`, rows: page.map((p) => ({ key: `page:${p.keys.join(" ")}`, label: p.label, keys: p.keys })) });
    const byScope = new Map<string, Row[]>();
    for (const a of activeActions(active)) {
      const keys = keysById.get(a.id);
      if (!keys) continue;
      const rows = byScope.get(a.scope) ?? [];
      rows.push({ key: a.id, label: a.label, keys });
      byScope.set(a.scope, rows);
    }
    const general = byScope.get("General") ?? [];
    general.push({ key: "page:v", label: "Voice briefing", keys: ["v"] }, { key: "page:esc", label: "Close", keys: ["esc"] });
    byScope.delete("General");
    out.push({ title: "General", rows: general });
    for (const [title, rows] of byScope) out.push({ title, rows });
    if (!q.trim()) return out;
    return out
      .map((b) => ({ ...b, rows: b.rows.filter((r) => rank(r.label, q, b.title)) }))
      .filter((b) => b.rows.length);
  }, [active, pathname, keysById, q]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-[rgba(8,8,7,.62)] px-4 pt-[min(72px,8vh)] backdrop-blur-[3px]"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        data-cc-overlay=""
        aria-labelledby="shortcut-title"
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            onClose();
          } else if (e.key === "Tab") {
            const f = [...(dialog.current?.querySelectorAll<HTMLElement>("input,button") ?? [])];
            const i = f.indexOf(document.activeElement as HTMLElement);
            e.preventDefault();
            f[(i + (e.shiftKey ? f.length - 1 : 1)) % f.length]?.focus();
          }
        }}
        className="flex max-h-[calc(100dvh-112px)] w-full max-w-[880px] flex-col overflow-hidden rounded-[22px] border border-[#2E2E2B] bg-[#161615] shadow-[0_24px_60px_rgba(0,0,0,.55)]"
      >
        <div className="border-line flex shrink-0 flex-wrap items-center gap-x-4 gap-y-3 border-b px-5 py-4">
          <h2 id="shortcut-title" className="text-text m-0 text-[15px] font-medium">
            Keyboard shortcuts
          </h2>
          <label className="bg-inner border-border focus-within:border-accent flex h-9 min-w-0 flex-1 basis-[200px] items-center gap-2 rounded-full border px-3">
            <Search size={14} className="text-faint shrink-0" aria-hidden />
            <input
              autoFocus
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Filter shortcuts…"
              aria-label="Filter shortcuts"
              autoComplete="off"
              spellCheck={false}
              style={{ outline: "none" }}
              className="text-text placeholder:text-faint min-w-0 flex-1 bg-transparent text-[13px]"
            />
          </label>
          <button type="button" onClick={onCustomize} className="bg-chip text-text-soft hover:text-text h-9 cursor-pointer rounded-full px-4 text-[13px]">
            Customize
          </button>
        </div>
        <div className="min-h-0 overflow-y-auto overscroll-contain px-5 py-4">
          {blocks.length === 0 && <p className="text-muted m-0 py-6 text-center text-[13px]">No shortcut matches “{q}”.</p>}
          <div className="columns-1 gap-8 sm:columns-2 lg:columns-3">
            {blocks.map((b) => (
              <section key={b.title} className="mb-5 break-inside-avoid">
                <h3 className="text-faint m-0 pb-1.5 text-[12px] font-normal">{b.title}</h3>
                <ul className="m-0 flex list-none flex-col p-0">
                  {b.rows.map((r) => (
                    <li key={r.key} className="border-line flex min-h-9 items-center justify-between gap-3 border-t py-1.5 text-[13px]">
                      <span className="text-text-soft min-w-0">{r.label}</span>
                      <Keys keys={r.keys} />
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        </div>
        <div className="border-line text-muted hidden shrink-0 items-center gap-2 border-t px-5 py-3 text-[12px] sm:flex">
          <span>Module shortcuts start with Shift and the module&apos;s letter, then one key. Press it and a hint shows what follows.</span>
        </div>
      </div>
    </div>
  );
}
