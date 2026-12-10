"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Bell,
  BookOpen,
  Bot,
  CalendarDays,
  Clock,
  FileText,
  FolderKanban,
  Highlighter,
  LayoutGrid,
  LoaderCircle,
  Mail,
  Newspaper,
  Plus,
  Rss,
  Search,
  Settings as Gear,
  SlidersHorizontal,
  SquareCheck,
  StickyNote,
  Users,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { PALETTE_EVENT } from "./palette-events";
import { resultText, searchStatus } from "./palette-text";
import { SETTINGS_SECTIONS } from "@/lib/settings-sections";
import { openSettings, settingsNav, urlWithSettings } from "@/components/settings/settings-nav";
import { PALETTE_ACTIONS, type PaletteAction } from "@/lib/palette-actions";
import { DEFAULT_DATE_PREFS, type DatePrefs } from "@/lib/format-date";
import type { SearchResult } from "@/lib/search/types";
import { cn } from "@/lib/cn";

type Kind = "page" | "setting" | "action" | "result";
type Item = { key: string; group: string; label: string; hint?: string; href: string; kind: Kind; icon?: string };
type SearchState = "idle" | "loading" | "done" | "error";

/** Actions offered in the empty palette (VITA-143): 3–5 things you start often, if the module is on. */
const SUGGESTED = ["New task", "New note", "New reminder", "Compose mail", "New calendar event"];
const RECENT_KEY = "cc:palette-recent";
const RECENT_MAX = 5;

/** One icon per kind of thing, so a row is recognisable before you read it. */
const GROUP_ICONS: Record<string, LucideIcon> = {
  Recent: Clock,
  Pages: LayoutGrid,
  "In settings": Gear,
  Actions: Zap,
  Suggested: Plus,
  People: Users,
  Mail,
  Notes: StickyNote,
  Tasks: SquareCheck,
  Projects: FolderKanban,
  News: Newspaper,
  Books: BookOpen,
  Highlights: Highlighter,
  Events: CalendarDays,
  Reminders: Bell,
  Assistant: Bot,
  Rules: SlidersHorizontal,
  Sources: Rss,
};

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
  if (m.size === 0) return <>{text}</>;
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

/* Recent items live in this browser only; storage may be blocked (private mode), so every access is guarded. */
function readRecent(): Item[] {
  try {
    const raw = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(raw) ? (raw as Item[]).filter((r) => r && typeof r.href === "string" && typeof r.label === "string") : [];
  } catch {
    return [];
  }
}
function rememberRecent(it: Item) {
  try {
    const next = [{ ...it, key: `recent:${it.href}`, icon: it.icon ?? it.group, group: "Recent" }, ...readRecent().filter((r) => r.href !== it.href)];
    localStorage.setItem(RECENT_KEY, JSON.stringify(next.slice(0, RECENT_MAX)));
  } catch {
    /* storage unavailable: no recents */
  }
}

export function CommandPalette({
  pages,
  datePrefs = DEFAULT_DATE_PREFS,
}: {
  pages: { label: string; href: string; module: string; keywords?: string[] }[];
  datePrefs?: DatePrefs;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [help, setHelp] = useState(false);
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const [results, setResults] = useState<SearchResult[]>([]);
  const [answered, setAnswered] = useState<{ q: string; ok: boolean } | null>(null);
  const [recent, setRecent] = useState<Item[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const restoreFocus = useRef<HTMLElement | null>(null);
  const activeModules = useMemo(() => new Set(pages.map((p) => p.module)), [pages]);

  const query = q.trim();
  const remote = query.length >= 2;
  const searchState: SearchState = !remote ? "idle" : answered?.q !== query ? "loading" : answered.ok ? "done" : "error";

  const show = useCallback(() => {
    restoreFocus.current = document.activeElement as HTMLElement;
    setQ("");
    setSel(0);
    setRecent(readRecent());
    setOpen(true);
  }, []);
  const close = useCallback(() => {
    setOpen(false);
    restoreFocus.current?.focus?.();
  }, []);

  // Global shortcuts: ⌘K palette, ? shortcuts, / search (⌘, settings: SettingsController) (a page that handles "/" itself
  // calls preventDefault and keeps it for its own search field).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement)?.tagName) || (e.target as HTMLElement)?.isContentEditable;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (open) close();
        else show();
      } else if (
        e.key === "/" &&
        !e.defaultPrevented &&
        !typing &&
        !open &&
        !help &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey
      ) {
        e.preventDefault();
        show();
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

  // Remote search, debounced. `answered` records which query the server last answered, so the
  // palette says "Searching…" (not "No matches") until every provider is done (VITA-143).
  useEffect(() => {
    if (!open || !remote) return;
    const ctl = new AbortController();
    const t = setTimeout(() => {
      fetch(`/api/search?q=${encodeURIComponent(query)}`, { signal: ctl.signal })
        .then((r) => {
          if (!r.ok) throw new Error(String(r.status));
          return r.json();
        })
        .then((d) => {
          setResults(d.results ?? []);
          setAnswered({ q: query, ok: true });
        })
        .catch(() => {
          if (ctl.signal.aborted) return;
          setResults([]);
          setAnswered({ q: query, ok: false });
        });
    }, 150);
    return () => {
      clearTimeout(t);
      ctl.abort();
    };
  }, [query, remote, open]);

  const items: Item[] = useMemo(() => {
    const out: Item[] = [];
    const allowed = (a: PaletteAction) => !a.module || activeModules.has(a.module);
    if (!query) {
      // Empty palette: what you opened lately + a few things to start. Pages appear once you type.
      out.push(...recent);
      const suggested = PALETTE_ACTIONS.filter((a) => allowed(a) && SUGGESTED.includes(a.label)).slice(0, 4);
      const shortcuts = PALETTE_ACTIONS.find((a) => a.href === SHORTCUTS_HREF);
      for (const a of shortcuts ? [...suggested, shortcuts] : suggested)
        out.push({ key: `a:${a.label}`, group: "Actions", label: a.label, href: a.href, kind: "action" });
      return out;
    }
    const fits = (label: string, extra = "") =>
      match(label, query) !== null || extra.toLowerCase().includes(query.toLowerCase());
    const pageList = [{ label: "Overview", href: "/", module: "core" }, ...pages];
    for (const p of pageList)
      if (fits(p.label, ("keywords" in p && p.keywords?.join(" ")) || ""))
        out.push({ key: `p:${p.href}`, group: "Pages", label: p.label, href: p.href, kind: "page" });
    // Settings open as a modal over the current page (`settings:<section>.<row>`).
    const shownSection = (s: (typeof SETTINGS_SECTIONS)[number]) => !s.module || activeModules.has(s.module);
    for (const s of SETTINGS_SECTIONS.filter(shownSection)) {
      if (fits(`Settings ${s.name}`, s.hint))
        out.push({
          key: `s:${s.id}`,
          group: "In settings",
          label: `Settings › ${s.name}`,
          hint: s.hint,
          href: `${SETTINGS_HREF}${s.id}`,
          kind: "setting",
        });
      for (const r of s.rows)
        if (fits(`${r.label}`, `${r.hint ?? ""} ${s.name}`))
          out.push({
            key: `s:${s.id}.${r.id}`,
            group: "In settings",
            label: `Settings › ${s.name} › ${r.label}`,
            hint: r.hint,
            href: `${SETTINGS_HREF}${s.id}.${r.id}`,
            kind: "setting",
          });
    }
    for (const a of PALETTE_ACTIONS)
      if (allowed(a) && fits(a.label, a.keywords)) out.push({ key: `a:${a.label}`, group: "Actions", label: a.label, href: a.href, kind: "action" });
    if (remote)
      for (const r of results) {
        const t = resultText(r, datePrefs);
        out.push({ key: `r:${r.id}`, group: r.group, label: t.title, hint: t.subtitle, href: r.href, kind: "result" });
      }
    return out;
  }, [query, remote, pages, results, activeModules, recent, datePrefs]);

  useEffect(() => {
    listRef.current?.querySelector(`[data-idx="${sel}"]`)?.scrollIntoView({ block: "nearest" });
  }, [sel]);

  const go = (it: Item, newTab = false) => {
    if (it.href === SHORTCUTS_HREF) {
      setOpen(false);
      setHelp(true);
      return;
    }
    rememberRecent(it);
    if (it.href.startsWith(SETTINGS_HREF)) {
      const target = it.href.slice(SETTINGS_HREF.length);
      if (newTab) window.open(urlWithSettings(location.pathname, location.search, target), "_blank", "noopener");
      else {
        // Focus goes back to what had it before the palette once the modal closes.
        settingsNav.opener = restoreFocus.current;
        setOpen(false);
        openSettings(target);
      }
      return;
    }
    if (newTab) window.open(it.href, "_blank", "noopener");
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
      e.stopPropagation();
      close();
    } else if (e.key === "Tab") e.preventDefault(); // focus stays trapped in the input
  };

  if (help) return <ShortcutHelp onClose={() => setHelp(false)} />;

  if (!open) return null;

  // Group consecutive items for headings (role=group keeps the listbox valid for screen readers).
  const groups: { name: string; rows: { it: Item; i: number }[] }[] = [];
  items.forEach((it, i) => {
    const last = groups[groups.length - 1];
    if (last?.name === it.group) last.rows.push({ it, i });
    else groups.push({ name: it.group, rows: [{ it, i }] });
  });
  const status = searchStatus(q, searchState, items.length > 0);

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col items-center bg-[rgba(8,8,7,.62)] px-4 pt-[min(96px,10vh)] backdrop-blur-[3px] sm:pt-24"
      onMouseDown={(e) => e.target === e.currentTarget && close()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Search"
        // Clicks inside the dialog never move focus off the input (focus trap, VITA-143).
        onMouseDown={(e) => {
          if (e.target !== inputRef.current) e.preventDefault();
        }}
        className="flex max-h-[calc(100dvh-120px)] w-full max-w-[640px] flex-col overflow-hidden rounded-[22px] border border-[#2E2E2B] bg-[#161615] shadow-[0_24px_60px_rgba(0,0,0,.55)]"
      >
        <label className="border-line flex shrink-0 items-center gap-3 border-b px-5 py-4">
          {searchState === "loading" ? (
            <LoaderCircle size={16} className="text-muted shrink-0 animate-spin motion-reduce:animate-none" aria-hidden />
          ) : (
            <Search size={16} className="text-muted shrink-0" aria-hidden />
          )}
          <input
            ref={inputRef}
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setSel(0);
            }}
            onKeyDown={onKeyDown}
            placeholder="Search or jump to…"
            aria-label="Search everything"
            role="combobox"
            aria-expanded="true"
            aria-controls="palette-list"
            aria-autocomplete="list"
            aria-activedescendant={items[sel] ? `pi-${sel}` : undefined}
            autoComplete="off"
            spellCheck={false}
            enterKeyHint="go"
            // The palette itself is the focus context; a ring around its only field is noise. Inline because
            // the global :focus-visible rule is unlayered and beats utilities.
            style={{ outline: "none" }}
            className="text-text placeholder:text-faint min-w-0 flex-1 bg-transparent text-base"
          />
          <button
            type="button"
            onClick={close}
            aria-label="Close search"
            tabIndex={-1}
            className="bg-chip text-muted hover:text-text cursor-pointer rounded-lg px-2 py-0.5 font-mono text-[11px]"
          >
            esc
          </button>
        </label>
        <div ref={listRef} id="palette-list" role="listbox" aria-label="Results" className="flex min-h-0 flex-col overflow-y-auto overscroll-contain p-2 sm:max-h-[440px]">
          {groups.map((g) => (
            <div key={`${g.name}-${g.rows[0].i}`} role="group" aria-labelledby={`pg-${g.rows[0].i}`} className="flex flex-col gap-0.5">
              <div id={`pg-${g.rows[0].i}`} className="text-faint px-3 pt-3 pb-1 text-[12px]">
                {g.name}
              </div>
              {g.rows.map(({ it, i }) => (
                <Row key={it.key} it={it} i={i} selected={i === sel} q={query} onHover={() => setSel(i)} onGo={(newTab) => go(it, newTab)} />
              ))}
            </div>
          ))}
          <div role="status" aria-live="polite" className={cn("text-muted px-3 text-sm", status ? "py-4" : "sr-only")}>
            {status ?? `${items.length} results`}
          </div>
        </div>
        <div className="border-line text-muted hidden shrink-0 gap-4 border-t px-5 py-3 text-[12px] sm:flex">
          <span>
            <kbd className="font-mono">↑↓</kbd> move
          </span>
          <span>
            <kbd className="font-mono">↵</kbd> open
          </span>
          <span>
            <kbd className="font-mono">⌘↵</kbd> new tab
          </span>
          <span className="ml-auto">
            <kbd className="font-mono">/</kbd> or <kbd className="font-mono">⌘K</kbd> opens this anywhere
          </span>
        </div>
      </div>
    </div>
  );
}

/** One result: icon, title on the first line (it always wins), subtitle on the second. */
function Row({ it, i, selected, q, onHover, onGo }: { it: Item; i: number; selected: boolean; q: string; onHover: () => void; onGo: (newTab: boolean) => void }) {
  const Icon = GROUP_ICONS[it.icon ?? it.group] ?? (it.kind === "action" ? Zap : FileText);
  const tip = it.hint ? `${it.label}\n${it.hint}` : it.label;
  return (
    <button
      type="button"
      id={`pi-${i}`}
      data-idx={i}
      role="option"
      aria-selected={selected}
      tabIndex={-1}
      title={tip}
      onMouseMove={selected ? undefined : onHover}
      onClick={(e) => onGo(e.metaKey || e.ctrlKey)}
      className={cn(
        "flex w-full min-w-0 cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-left",
        selected ? "bg-chip text-text" : "text-text-soft",
      )}
    >
      <span className={cn("grid h-8 w-8 shrink-0 place-items-center rounded-[10px]", selected ? "bg-inner text-text" : "text-faint")}>
        <Icon size={15} aria-hidden />
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-[14px] leading-5">
          <Highlight text={it.label} q={q} />
        </span>
        {it.hint && <span className="text-faint truncate text-[12px] leading-4">{it.hint}</span>}
      </span>
      {selected && (
        <kbd aria-hidden className="text-muted hidden shrink-0 font-mono text-[11px] sm:inline">
          ↵
        </kbd>
      )}
    </button>
  );
}

/** ⌘K action that opens the shortcut overview instead of navigating. */
const SHORTCUTS_HREF = "#shortcuts";
/** ⌘K items that open the settings modal over the current page (`settings:news.rules`). */
const SETTINGS_HREF = "settings:";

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
    ["⌘K or /", "Search and jump"],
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
      <div role="dialog" aria-modal="true" aria-labelledby="shortcut-title" className="bg-card border-border w-full max-w-sm rounded-[22px] border p-6">
        <h2 id="shortcut-title" className="text-text pb-3 text-[15px] font-medium">
          Keyboard shortcuts
        </h2>
        {rows.map(([k, v]) => (
          <div key={k} className="border-line flex justify-between border-t py-2.5">
            <span>{v}</span>
            <kbd className="bg-chip rounded-lg px-2 font-mono text-[12px]">{k}</kbd>
          </div>
        ))}
        <button
          autoFocus
          onClick={onClose}
          onKeyDown={(e) => e.key === "Tab" && e.preventDefault()}
          className="bg-chip mt-4 cursor-pointer rounded-full px-4 py-2 text-[13px]"
        >
          Close
        </button>
      </div>
    </div>
  );
}
