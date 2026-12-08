"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Search, Settings as Gear, CornerDownLeft, ArrowRight } from "lucide-react";
import { PALETTE_EVENT } from "./palette-events";
import { SETTINGS_SECTIONS } from "@/lib/settings-sections";
import { PALETTE_ACTIONS } from "@/lib/palette-actions";
import type { SearchResult } from "@/lib/search/types";
import { cn } from "@/lib/cn";

type Item = { key: string; group: string; label: string; hint?: string; href: string; kind: "page" | "setting" | "action" | "result" };

/** Fuzzy subsequence match; returns matched indexes or null. */
function match(text: string, q: string): number[] | null {
  if (!q) return [];
  const t = text.toLowerCase();
  const s = q.toLowerCase();
  const direct = t.indexOf(s);
  if (direct >= 0) return Array.from({ length: s.length }, (_, i) => direct + i);
  const idx: number[] = [];
  let j = 0;
  for (let i = 0; i < t.length && j < s.length; i++) {
    if (t[i] === s[j]) {
      idx.push(i);
      j++;
    }
  }
  return j === s.length ? idx : null;
}

function Highlight({ text, q }: { text: string; q: string }) {
  const m = new Set(match(text, q) ?? []);
  return (
    <>
      {[...text].map((ch, i) =>
        m.has(i) ? (
          <b key={i} className="text-text font-medium">
            {ch}
          </b>
        ) : (
          <span key={i}>{ch}</span>
        ),
      )}
    </>
  );
}

export function CommandPalette({ pages }: { pages: { label: string; href: string; module: string; keywords?: string[] }[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [help, setHelp] = useState(false);
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const [results, setResults] = useState<SearchResult[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const restoreFocus = useRef<HTMLElement | null>(null);
  const activeModules = useMemo(() => new Set(pages.map((p) => p.module)), [pages]);

  const show = useCallback(() => {
    restoreFocus.current = document.activeElement as HTMLElement;
    setQ("");
    setSel(0);
    setOpen(true);
  }, []);
  const close = useCallback(() => {
    setOpen(false);
    restoreFocus.current?.focus?.();
  }, []);

  // Global shortcuts: ⌘K palette, ⌘, settings, ? shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement)?.tagName) || (e.target as HTMLElement)?.isContentEditable;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (open) close();
        else show();
      } else if ((e.metaKey || e.ctrlKey) && e.key === ",") {
        e.preventDefault();
        router.push("/settings");
      } else if (e.key === "?" && !typing && !open) {
        e.preventDefault();
        setHelp((h) => !h);
      } else if (e.key === "Escape" && help) setHelp(false);
      else if (e.key === "Escape" && open) {
        e.preventDefault();
        close();
      }
    };
    const onOpen = () => show();
    window.addEventListener("keydown", onKey);
    window.addEventListener(PALETTE_EVENT, onOpen);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener(PALETTE_EVENT, onOpen);
    };
  }, [open, help, show, close, router]);

  // Lock page scroll (body and the #content scroller) + focus input while open
  useEffect(() => {
    if (!open) return;
    inputRef.current?.focus();
    return lockScroll();
  }, [open]);

  // Remote search, debounced
  useEffect(() => {
    if (!open || q.trim().length < 2) return;
    const ctl = new AbortController();
    const t = setTimeout(() => {
      fetch(`/api/search?q=${encodeURIComponent(q)}`, { signal: ctl.signal })
        .then((r) => (r.ok ? r.json() : { results: [] }))
        .then((d) => setResults(d.results ?? []))
        .catch(() => {});
    }, 150);
    return () => {
      clearTimeout(t);
      ctl.abort();
    };
  }, [q, open]);

  const items: Item[] = useMemo(() => {
    const out: Item[] = [];
    const fits = (label: string, extra = "") => match(label, q) !== null || (q && extra.toLowerCase().includes(q.toLowerCase()));
    const pageList = [{ label: "Overview", href: "/", module: "core" }, ...pages, { label: "Settings", href: "/settings", module: "core" }];
    for (const p of pageList)
      if (fits(p.label, ("keywords" in p && p.keywords?.join(" ")) || ""))
        out.push({ key: `p:${p.href}`, group: "Pages", label: p.label, href: p.href, kind: "page", hint: "Open page ↵" });
    if (q)
      for (const s of SETTINGS_SECTIONS)
        if (fits(`Settings ${s.name}`, s.hint))
          out.push({ key: `s:${s.id}`, group: "In settings", label: `Settings / ${s.name}`, hint: s.hint, href: `/settings#${s.id}`, kind: "setting" });
    for (const a of PALETTE_ACTIONS)
      if ((!a.module || activeModules.has(a.module)) && fits(a.label, a.keywords))
        out.push({ key: `a:${a.label}`, group: "Actions", label: a.label, href: a.href, kind: "action" });
    if (q.trim().length >= 2) for (const r of results) out.push({ key: `r:${r.id}`, group: r.group, label: r.title, hint: r.subtitle, href: r.href, kind: "result" });
    return out;
  }, [q, pages, results, activeModules]);

  useEffect(() => {
    listRef.current?.querySelector(`[data-idx="${sel}"]`)?.scrollIntoView({ block: "nearest" });
  }, [sel]);

  const go = (it: Item, newTab = false) => {
    if (it.href === SHORTCUTS_HREF) {
      setOpen(false);
      setHelp(true);
      return;
    }
    if (newTab) window.open(it.href, "_blank");
    else router.push(it.href);
    close();
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setSel((s) => Math.min(items.length - 1, s + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSel((s) => Math.max(0, s - 1));
    } else if (e.key === "Enter" && items[sel]) {
      e.preventDefault();
      go(items[sel], e.metaKey || e.ctrlKey);
    } else if (e.key === "Escape") {
      e.preventDefault();
      close();
    } else if (e.key === "Tab") e.preventDefault(); // focus stays trapped in the input
  };

  if (help) return <ShortcutHelp onClose={() => setHelp(false)} />;

  if (!open) return null;

  let lastGroup = "";
  return (
    <div
      className="fixed inset-0 z-50 flex flex-col items-center bg-[rgba(8,8,7,.62)] px-4 pt-24 backdrop-blur-[3px]"
      onMouseDown={(e) => e.target === e.currentTarget && close()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        className="w-full max-w-[600px] overflow-hidden rounded-[22px] border border-[#2E2E2B] bg-[#161615] shadow-[0_24px_60px_rgba(0,0,0,.55)]"
      >
        <label className="border-line flex items-center gap-3 border-b px-5 py-[18px]">
          <Search size={16} className="text-muted" aria-hidden />
          <input
            ref={inputRef}
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setSel(0);
            }}
            onKeyDown={onKeyDown}
            placeholder="Ask Claude, search or jump…"
            aria-label="Search"
            role="combobox"
            aria-expanded="true"
            aria-controls="palette-list"
            aria-activedescendant={items[sel] ? `pi-${sel}` : undefined}
            className="text-text placeholder:text-faint min-w-0 flex-1 bg-transparent text-base outline-none"
          />
          <span className="bg-chip text-muted rounded-lg px-2 py-0.5 font-mono text-[11px]">esc</span>
        </label>
        <div ref={listRef} id="palette-list" role="listbox" className="flex max-h-[420px] flex-col gap-0.5 overflow-y-auto p-2.5">
          {items.length === 0 && <div className="text-muted px-3 py-6 text-sm">No matches.</div>}
          {items.map((it, i) => {
            const header = it.group !== lastGroup;
            lastGroup = it.group;
            return (
              <div key={it.key}>
                {header && <div className="lbl px-3 pt-3 pb-1 text-[10px]">{it.group}</div>}
                <button
                  id={`pi-${i}`}
                  data-idx={i}
                  role="option"
                  aria-selected={i === sel}
                  tabIndex={-1}
                  onMouseDown={(e) => e.preventDefault() /* focus stays in the input (trap) */}
                  onMouseEnter={() => setSel(i)}
                  onClick={(e) => go(it, e.metaKey || e.ctrlKey)}
                  className={cn(
                    "flex w-full cursor-pointer items-center gap-3 rounded-xl px-3 py-2.5 text-left",
                    i === sel ? "bg-chip text-text" : "text-text-soft",
                  )}
                >
                  <span className="text-faint grid w-7 shrink-0 place-items-center">
                    {it.kind === "page" ? (
                      it.href === "/settings" ? <Gear size={15} /> : <CornerDownLeft size={14} />
                    ) : it.kind === "action" ? (
                      <ArrowRight size={14} />
                    ) : (
                      "›"
                    )}
                  </span>
                  <span className="min-w-0 flex-1 truncate">
                    <Highlight text={it.label} q={q} />
                  </span>
                  {it.hint && <span className="text-faint shrink-0 truncate text-[12px]">{it.hint}</span>}
                </button>
              </div>
            );
          })}
        </div>
        <div className="border-line text-muted flex gap-4 border-t px-5 py-3 text-[12px]">
          <span>
            <kbd className="font-mono">↑↓</kbd> move
          </span>
          <span>
            <kbd className="font-mono">↵</kbd> open
          </span>
          <span>
            <kbd className="font-mono">⌘↵</kbd> new tab
          </span>
        </div>
      </div>
    </div>
  );
}

/** ⌘K action that opens the shortcut overview instead of navigating. */
const SHORTCUTS_HREF = "#shortcuts";

/** Locks page scroll while an overlay is open. The real scroller is #content (VITA-118). */
function lockScroll() {
  const els = [document.body, document.getElementById("content")].filter(Boolean) as HTMLElement[];
  const prev = els.map((el) => el.style.overflow);
  els.forEach((el) => (el.style.overflow = "hidden"));
  return () => els.forEach((el, i) => (el.style.overflow = prev[i]));
}

function ShortcutHelp({ onClose }: { onClose: () => void }) {
  // Overlay rules (VITA-118): scroll lock, focus trapped on the close button, focus returns afterwards.
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const unlock = lockScroll();
    return () => {
      unlock();
      before?.focus?.();
    };
  }, []);
  const rows = [
    ["⌘K", "Command palette"],
    ["⌘,", "Settings"],
    ["?", "This overview"],
    ["E", "Edit dashboard (overview)"],
    ["V", "Voice briefing (overview)"],
    ["Esc", "Close"],
  ];
  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-[rgba(8,8,7,.62)] px-4 backdrop-blur-[3px]"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div role="dialog" aria-modal="true" aria-label="Keyboard shortcuts" className="bg-card border-border w-full max-w-sm rounded-[22px] border p-6">
        <div className="lbl text-text pb-3">Keyboard shortcuts</div>
        {rows.map(([k, v]) => (
          <div key={k} className="border-line flex justify-between border-t py-2.5">
            <span>{v}</span>
            <span className="bg-chip rounded-lg px-2 font-mono text-[12px]">{k}</span>
          </div>
        ))}
        <button
          autoFocus
          onClick={onClose}
          onKeyDown={(e) => e.key === "Tab" && e.preventDefault()}
          className="bg-chip mt-4 cursor-pointer rounded-full px-4 py-2 text-xs">
          Close · esc
        </button>
      </div>
    </div>
  );
}
