"use client";
// ⌘K launcher (docs/shortcuts.md): every action with its shortcut, fuzzy search over actions,
// settings and the module search, pick steps ("New task in project…"), and an actions menu (⌘K on
// a row) to change, reset or turn off a row's shortcut. Also hosts the app-wide shortcut engine and
// the "?" cheat sheet, so one component owns every global key.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import {
  Bell,
  BookOpen,
  Bot,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clock,
  FileText,
  FolderKanban,
  Highlighter,
  Keyboard,
  LayoutGrid,
  LoaderCircle,
  Mail,
  Newspaper,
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
import { resultText, searchStatus } from "./palette-text";
import { SETTINGS_SECTIONS } from "@/lib/settings-sections";
import { moduleByPath } from "@/lib/modules";
import { openSettings, settingsNav, urlWithSettings } from "@/components/settings/settings-nav";
import { DEFAULT_DATE_PREFS, type DatePrefs } from "@/lib/format-date";
import type { SearchResult } from "@/lib/search/types";
import { cn } from "@/lib/cn";
import { rank } from "@/lib/shortcuts/fuzzy";
import { eventToStep, type Step } from "@/lib/shortcuts/keys";
import type { ShortcutOverrides } from "@/lib/shortcuts/match";
import { actionById, activeActions, GROUP_ORDER, type ShortcutAction } from "@/lib/shortcuts/registry";
import { pickOptionsAction, resetShortcutAction, saveShortcutAction, type PickOption } from "@/server/shortcuts/actions";
import { Keys, KeyCap } from "@/components/ui/kbd";
import { ShortcutEngine, isTypingTarget } from "@/components/shortcuts/ShortcutEngine";
import { ShortcutRecorder } from "@/components/shortcuts/ShortcutRecorder";
import { CheatSheet } from "@/components/shortcuts/CheatSheet";
import { foreignModalOpen, HELP_EVENT, LAUNCHER_EVENT, seedOverrides, setOverrides, useKeysById, useOverrides, type LauncherRequest } from "@/components/shortcuts/store";

type Kind = "action" | "setting" | "result" | "option";
type Item = {
  key: string;
  group: string;
  label: string;
  hint?: string;
  href: string;
  kind: Kind;
  icon?: string;
  actionId?: string;
  idx?: number[];
  score?: number;
};
type SearchState = "idle" | "loading" | "done" | "error";
type View = { kind: "root" } | { kind: "pick"; actionId: string } | { kind: "record"; actionId: string };

const RECENT_KEY = "cc:palette-recent";
const RECENT_MAX = 5;
/** Never listed: they are how you got here. */
const HIDDEN = new Set(["core.launcher", "core.search"]);
/** Section order of the empty launcher. */
const EMPTY_ORDER = ["Recent", "Navigation", "Create", "Module actions", "Settings", "General"];

/** One icon per module / kind of thing, so a row is recognisable before you read it. */
const ICONS: Record<string, LucideIcon> = {
  Recent: Clock,
  General: Keyboard,
  Settings: Gear,
  "In settings": Gear,
  Overview: LayoutGrid,
  Mail,
  Calendar: CalendarDays,
  Projects: FolderKanban,
  Notes: StickyNote,
  Reminders: Bell,
  Reading: BookOpen,
  News: Newspaper,
  People: Users,
  Tasks: SquareCheck,
  Books: BookOpen,
  Highlights: Highlighter,
  Events: CalendarDays,
  Assistant: Bot,
  Rules: SlidersHorizontal,
  Sources: Rss,
};

function Highlight({ text, idx }: { text: string; idx?: number[] }) {
  if (!idx?.length) return <>{text}</>;
  const m = new Set(idx);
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
    const next = [{ ...it, idx: undefined, key: `recent:${it.href}`, icon: it.icon ?? it.group, group: "Recent" }, ...readRecent().filter((r) => r.href !== it.href)];
    localStorage.setItem(RECENT_KEY, JSON.stringify(next.slice(0, RECENT_MAX)));
  } catch {
    /* storage unavailable: no recents */
  }
}

const actionItem = (a: ShortcutAction, hit?: { score: number; idx: number[] }): Item => ({
  key: `a:${a.id}`,
  group: a.group,
  label: a.label,
  hint: a.scope !== "General" && !a.label.toLowerCase().includes(a.scope.toLowerCase()) ? a.scope : undefined,
  href: a.href,
  kind: "action",
  icon: a.group === "Settings" ? "Settings" : a.scope,
  actionId: a.id,
  idx: hit?.idx,
  score: hit?.score,
});

/** Groups consecutive items under one heading. */
function grouped(items: Item[]) {
  const groups: { name: string; rows: { it: Item; i: number }[] }[] = [];
  items.forEach((it, i) => {
    const last = groups[groups.length - 1];
    if (last?.name === it.group) last.rows.push({ it, i });
    else groups.push({ name: it.group, rows: [{ it, i }] });
  });
  return groups;
}

export function CommandPalette({
  pages,
  datePrefs = DEFAULT_DATE_PREFS,
  overrides = {},
}: {
  pages: { label: string; href: string; module: string; keywords?: string[] }[];
  datePrefs?: DatePrefs;
  overrides?: ShortcutOverrides;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [help, setHelp] = useState(false);
  const [view, setView] = useState<View>({ kind: "root" });
  const [q, setQ] = useState("");
  const [rootQ, setRootQ] = useState("");
  const [sel, setSel] = useState(0);
  const [menu, setMenu] = useState<number | null>(null);
  const [results, setResults] = useState<SearchResult[]>([]);
  const [answered, setAnswered] = useState<{ q: string; ok: boolean } | null>(null);
  const [recent, setRecent] = useState<Item[]>([]);
  const [options, setOptions] = useState<{ actionId: string; list: PickOption[] | null; error?: string } | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const restoreFocus = useRef<HTMLElement | null>(null);
  const activeModules = useMemo(() => new Set(pages.map((p) => p.module)), [pages]);
  const keysById = useKeysById();
  const userOverrides = useOverrides();

  useLayoutEffect(() => seedOverrides(overrides), [overrides]);

  const query = view.kind === "root" ? q.trim() : "";
  const remote = query.length >= 2;
  const searchState: SearchState = !remote ? "idle" : answered?.q !== query ? "loading" : answered.ok ? "done" : "error";

  const show = useCallback((req: LauncherRequest = {}) => {
    if (!document.querySelector("[data-cc-launcher]")) restoreFocus.current = document.activeElement as HTMLElement;
    setHelp(false);
    setQ("");
    setRootQ("");
    setSel(0);
    setMenu(null);
    setRecent(readRecent());
    setView(req.record ? { kind: "record", actionId: req.record } : req.pick ? { kind: "pick", actionId: req.pick } : { kind: "root" });
    setOpen(true);
  }, []);
  const close = useCallback(() => {
    setOpen(false);
    setMenu(null);
    restoreFocus.current?.focus?.();
  }, []);
  const back = useCallback(() => {
    setView({ kind: "root" });
    setQ(rootQ);
    setSel(0);
    setMenu(null);
    requestAnimationFrame(() => inputRef.current?.focus());
  }, [rootQ]);
  const say = useCallback((text?: string) => {
    if (!text) return;
    setFlash(text);
    setTimeout(() => setFlash((f) => (f === text ? null : f)), 2200);
  }, []);

  /** Opens a path, a settings target, or one of the launcher's own targets. */
  const navigate = useCallback(
    (href: string, newTab = false) => {
      if (href === "#launcher" || href === "#search") return show();
      if (href === "#shortcuts") {
        setOpen(false);
        setHelp(true);
        return;
      }
      if (href.startsWith(SETTINGS_HREF)) {
        const target = href.slice(SETTINGS_HREF.length);
        if (newTab) window.open(urlWithSettings(location.pathname, location.search, target), "_blank", "noopener");
        else {
          // Focus goes back to what had it before the launcher once the modal closes.
          settingsNav.opener = restoreFocus.current ?? (document.activeElement as HTMLElement);
          setOpen(false);
          setHelp(false);
          openSettings(target);
        }
        return;
      }
      if (newTab) window.open(href, "_blank", "noopener");
      else router.push(href);
      setOpen(false);
      setHelp(false);
    },
    [router, show],
  );

  const runAction = useCallback(
    (id: string, newTab = false) => {
      const a = actionById(id);
      if (!a) return;
      if (a.pick) {
        if (!open) show({ pick: id });
        else {
          setRootQ(q);
          setQ("");
          setSel(0);
          setMenu(null);
          setView({ kind: "pick", actionId: id });
        }
        return;
      }
      navigate(a.href, newTab);
    },
    [open, q, show, navigate],
  );

  const onEngineRun = useCallback(
    (id: string) => {
      if (id === "core.launcher") return open ? close() : show();
      runAction(id);
    },
    [open, close, show, runAction],
  );

  // Fixed keys that pages may claim first ("/" in mail and calendar search): bubble phase, after them.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      if (isTypingTarget(e.target)) return;
      const step = eventToStep(e);
      const modal = foreignModalOpen();
      if (step === "/" && !open && !help && !modal) {
        e.preventDefault();
        show();
      } else if (step === "?" && !open && !modal) {
        e.preventDefault();
        setHelp((h) => !h);
      } else if (e.key === "Escape" && help) setHelp(false);
    };
    const onOpen = (e: Event) => show((e as CustomEvent<LauncherRequest>).detail ?? {});
    const onHelp = () => {
      setOpen(false);
      setHelp(true);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener(LAUNCHER_EVENT, onOpen);
    window.addEventListener(HELP_EVENT, onHelp);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener(LAUNCHER_EVENT, onOpen);
      window.removeEventListener(HELP_EVENT, onHelp);
    };
  }, [open, help, show]);

  // Lock page scroll (body and the #content scroller) while open; focus follows the view.
  useEffect(() => {
    if (!open) return;
    return lockScroll();
  }, [open]);
  useEffect(() => {
    if (open && view.kind !== "record") inputRef.current?.focus();
  }, [open, view.kind]);

  // Pick step options (loaded each time, they change: new projects).
  const pickId = view.kind === "pick" ? view.actionId : null;
  useEffect(() => {
    if (!pickId) return;
    let live = true;
    const a = actionById(pickId);
    if (!a?.pick) return;
    pickOptionsAction(a.pick).then((r) => {
      if (!live) return;
      setOptions(r.ok ? { actionId: pickId, list: r.data } : { actionId: pickId, list: [], error: r.error });
    });
    return () => {
      live = false;
    };
  }, [pickId]);

  // Remote search, debounced. `answered` records which query the server last answered, so the
  // launcher says "Searching…" (not "No matches") until every provider is done (VITA-143).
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

  const actions = useMemo(() => activeActions(activeModules).filter((a) => !HIDDEN.has(a.id)), [activeModules]);

  const items: Item[] = useMemo(() => {
    if (view.kind === "pick") {
      const list = options?.actionId === view.actionId ? options.list : null;
      if (!list) return [];
      const a = actionById(view.actionId)!;
      const out: Item[] = [];
      for (const o of list) {
        const hit = rank(o.label, q);
        if (hit) out.push({ key: `o:${o.id}`, group: "Projects", label: o.label, hint: o.hint, href: a.href.replace("{id}", o.id), kind: "option", icon: "Projects", idx: hit.idx, score: hit.score });
      }
      return q.trim() ? out.sort((x, y) => (y.score ?? 0) - (x.score ?? 0)) : out;
    }
    if (view.kind === "record") return [];
    if (!query) {
      // Recents of modules that are off are dropped; an action shown under Recent isn't repeated below.
      const live = recent.filter((r) => (r.actionId ? actions.some((a) => a.id === r.actionId) : !moduleByPath(r.href) || activeModules.has(moduleByPath(r.href)!.id)));
      const out: Item[] = live.map((r) => ({ ...r, kind: r.kind ?? "action" }));
      const inRecent = new Set(live.map((r) => r.actionId).filter(Boolean));
      for (const g of EMPTY_ORDER.slice(1)) for (const a of actions) if (a.group === g && !inRecent.has(a.id)) out.push(actionItem(a));
      return out;
    }
    // Ranked: rows sorted inside each section, sections by their best row; module search last.
    const sections = new Map<string, Item[]>();
    const add = (it: Item) => sections.set(it.group, [...(sections.get(it.group) ?? []), it]);
    for (const a of actions) {
      const hit = rank(a.label, query, `${a.keywords ?? ""} ${a.scope}`);
      if (hit) add(actionItem(a, hit));
    }
    const shownSection = (s: (typeof SETTINGS_SECTIONS)[number]) => !s.module || activeModules.has(s.module);
    for (const s of SETTINGS_SECTIONS.filter(shownSection)) {
      const hit = rank(`Settings › ${s.name}`, query, s.hint);
      if (hit && !actions.some((a) => a.href === `${SETTINGS_HREF}${s.id}`))
        add({ key: `s:${s.id}`, group: "Settings", label: `Settings › ${s.name}`, hint: s.hint, href: `${SETTINGS_HREF}${s.id}`, kind: "setting", icon: "Settings", idx: hit.idx, score: hit.score - 50 });
      for (const r of s.rows) {
        const rh = rank(r.label, query, `${r.hint ?? ""} ${s.name}`);
        if (rh && !actions.some((a) => a.href === `${SETTINGS_HREF}${s.id}.${r.id}`))
          add({ key: `s:${s.id}.${r.id}`, group: "Settings", label: r.label, hint: `Settings › ${s.name}`, href: `${SETTINGS_HREF}${s.id}.${r.id}`, kind: "setting", icon: "Settings", idx: rh.idx, score: rh.score - 80 });
      }
    }
    const ranked = [...sections.entries()]
      .map(([name, rows]) => ({ name, rows: rows.sort((x, y) => (y.score ?? 0) - (x.score ?? 0)) }))
      .sort((x, y) => (y.rows[0].score ?? 0) - (x.rows[0].score ?? 0) || GROUP_ORDER.indexOf(x.name as never) - GROUP_ORDER.indexOf(y.name as never));
    const out = ranked.flatMap((s) => s.rows);
    if (remote)
      for (const r of results) {
        const t = resultText(r, datePrefs);
        out.push({ key: `r:${r.id}`, group: r.group, label: t.title, hint: t.subtitle, href: r.href, kind: "result", icon: r.group });
      }
    return out;
  }, [view, options, q, query, remote, recent, actions, activeModules, results, datePrefs]);

  useEffect(() => {
    listRef.current?.querySelector(`[data-idx="${sel}"]`)?.scrollIntoView({ block: "nearest" });
  }, [sel]);

  const go = (it: Item, newTab = false) => {
    if (it.kind !== "option") rememberRecent(it);
    if (it.actionId) runAction(it.actionId, newTab);
    else navigate(it.href, newTab);
  };

  /* Actions menu (⌘K on a row). */
  const current = items[sel];
  const currentAction = current?.actionId ? actionById(current.actionId) : undefined;
  type MenuId = "open" | "tab" | "record" | "reset" | "off";
  const menuItems = useMemo(() => {
    if (!current) return [];
    const m: { id: MenuId; label: string; keys?: Step[] }[] = [];
    m.push({ id: "open", label: currentAction?.pick ? "Choose…" : "Open", keys: ["enter"] });
    if (current.href.startsWith("/") && !currentAction?.pick) m.push({ id: "tab", label: "Open in new tab", keys: ["mod+enter"] });
    if (currentAction && !currentAction.locked) {
      const has = keysById.has(currentAction.id);
      m.push({ id: "record", label: has ? "Change shortcut…" : "Add shortcut…" });
      if (currentAction.id in userOverrides) m.push({ id: "reset", label: "Reset to default" });
      if (has) m.push({ id: "off", label: "Turn off shortcut" });
    }
    return m;
  }, [current, currentAction, keysById, userOverrides]);

  function runMenu(id: MenuId) {
    if (!current) return;
    if (id === "open") go(current);
    else if (id === "tab") go(current, true);
    else if (currentAction && id === "record") startRecord(currentAction.id);
    else if (currentAction && id === "reset") mutate(() => resetShortcutAction(currentAction.id), "Shortcut reset");
    else if (currentAction && id === "off") mutate(() => saveShortcutAction(currentAction.id, null), "Shortcut turned off");
  }

  function startRecord(id: string) {
    setRootQ(q);
    setMenu(null);
    setView({ kind: "record", actionId: id });
  }
  function mutate(fn: () => Promise<{ ok: true; data: ShortcutOverrides } | { ok: false; error: string }>, done: string) {
    setMenu(null);
    void fn().then((r) => {
      if (r.ok) {
        setOverrides(r.data);
        say(done);
      } else say(r.error);
    });
  }

  const onKeyDown = (e: React.KeyboardEvent) => {
    const step = eventToStep(e.nativeEvent);
    if (step === "mod+k") {
      e.preventDefault();
      if (view.kind === "root" && items[sel]) setMenu((m) => (m === null ? 0 : null));
      else if (view.kind !== "root") back();
      else close();
      return;
    }
    if (menu !== null) {
      if (e.key === "ArrowDown") setMenu((m) => Math.min(menuItems.length - 1, (m ?? 0) + 1));
      else if (e.key === "ArrowUp") setMenu((m) => Math.max(0, (m ?? 0) - 1));
      else if (e.key === "Enter" && menuItems[menu]) runMenu(menuItems[menu].id);
      else if (e.key === "Escape") setMenu(null);
      else if (e.key !== "Tab") return setMenu(null);
      e.preventDefault();
      e.stopPropagation();
      return;
    }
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
      if (view.kind !== "root") back();
      else close();
    } else if (e.key === "Backspace" && !q && view.kind !== "root") {
      e.preventDefault();
      back();
    } else if (e.key === "Tab") e.preventDefault(); // focus stays trapped in the input
  };

  const engine = <ShortcutEngine active={activeModules} paused={open} onRun={onEngineRun} />;

  if (help)
    return (
      <>
        {engine}
        <CheatSheet
          active={activeModules}
          pathname={pathname}
          onClose={() => setHelp(false)}
          onCustomize={() => {
            setHelp(false);
            openSettings("shortcuts");
          }}
        />
      </>
    );
  if (!open) return engine;

  const groups = grouped(items);
  const viewAction = view.kind !== "root" ? actionById(view.actionId) : undefined;
  const loadingOptions = view.kind === "pick" && options?.actionId !== view.actionId;
  const status =
    view.kind === "pick"
      ? loadingOptions
        ? null
        : options?.error
          ? options.error
          : items.length
            ? null
            : q.trim()
              ? `No project matches “${q.trim()}”.`
              : "No projects yet."
      : searchStatus(q, searchState, items.length > 0);
  const primary = current ? (currentAction?.pick ? "Choose" : current.kind === "result" || current.kind === "option" || current.kind === "setting" ? "Open" : "Run") : null;

  return (
    <>
      {engine}
      <div
        data-cc-launcher=""
        className="fixed inset-0 z-50 flex flex-col items-center bg-[rgba(8,8,7,.62)] px-4 pt-[min(96px,10vh)] backdrop-blur-[3px] transition-opacity duration-150 motion-reduce:transition-none sm:pt-24 starting:opacity-0"
        onMouseDown={(e) => e.target === e.currentTarget && close()}
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Launcher"
          data-cc-overlay=""
          // Clicks inside the dialog never move focus off the input (focus trap, VITA-143).
          onMouseDown={(e) => {
            const t = e.target as HTMLElement;
            if (t !== inputRef.current && !t.closest("[data-shortcut-recorder]")) e.preventDefault();
          }}
          className="relative flex max-h-[calc(100dvh-120px)] w-full max-w-[680px] flex-col overflow-hidden rounded-[22px] border border-[#2E2E2B] bg-[#161615] shadow-[0_24px_60px_rgba(0,0,0,.55)] transition-[opacity,transform] duration-150 ease-out motion-reduce:transition-none starting:translate-y-1 starting:scale-[.985] starting:opacity-0"
        >
          <label className="border-line flex h-[58px] shrink-0 items-center gap-3 border-b px-5">
            {viewAction ? (
              <button
                type="button"
                onClick={back}
                tabIndex={-1}
                aria-label="Back"
                className="bg-chip text-text-soft hover:text-text -ml-1.5 flex h-7 max-w-[55%] shrink-0 cursor-pointer items-center gap-1 rounded-full pr-3 pl-1.5 text-[13px]"
              >
                <ChevronLeft size={15} aria-hidden className="shrink-0" />
                <span className="truncate">{view.kind === "record" ? "Shortcut" : viewAction.label.replace(/…$/, "")}</span>
              </button>
            ) : searchState === "loading" ? (
              <LoaderCircle size={16} className="text-muted shrink-0 animate-spin motion-reduce:animate-none" aria-hidden />
            ) : (
              <Search size={16} className="text-muted shrink-0" aria-hidden />
            )}
            {view.kind === "record" ? (
              <span className="text-text min-w-0 flex-1 truncate text-base">{viewAction?.label}</span>
            ) : (
              <input
                ref={inputRef}
                value={q}
                onChange={(e) => {
                  setQ(e.target.value);
                  setSel(0);
                  setMenu(null);
                }}
                onKeyDown={onKeyDown}
                placeholder={view.kind === "pick" ? "Pick a project…" : "Search or run a command…"}
                aria-label={view.kind === "pick" ? "Pick a project" : "Search and run commands"}
                role="combobox"
                aria-expanded="true"
                aria-controls="palette-list"
                aria-autocomplete="list"
                aria-activedescendant={items[sel] ? `pi-${sel}` : undefined}
                autoComplete="off"
                spellCheck={false}
                enterKeyHint="go"
                // The launcher itself is the focus context; a ring around its only field is noise. Inline because
                // the global :focus-visible rule is unlayered and beats utilities.
                style={{ outline: "none" }}
                className="text-text placeholder:text-faint min-w-0 flex-1 bg-transparent text-base"
              />
            )}
            <button
              type="button"
              onClick={close}
              aria-label="Close launcher"
              tabIndex={-1}
              className="bg-chip text-muted hover:text-text cursor-pointer rounded-lg px-2 py-0.5 font-mono text-[11px]"
            >
              esc
            </button>
          </label>

          {view.kind === "record" ? (
            <div key="record" className="transition-[opacity,transform] duration-150 ease-out motion-reduce:transition-none sm:h-[420px] starting:translate-x-1.5 starting:opacity-0">
              <ShortcutRecorder
                actionId={view.actionId}
                onDone={(msg) => {
                  back();
                  say(msg);
                }}
              />
            </div>
          ) : (
            <div
              key={view.kind === "pick" ? `pick:${view.actionId}` : "root"}
              ref={listRef}
              id="palette-list"
              role="listbox"
              aria-label={view.kind === "pick" ? "Projects" : "Results"}
              className="flex min-h-0 flex-col overflow-y-auto overscroll-contain p-2 transition-[opacity,transform] duration-150 ease-out motion-reduce:transition-none sm:h-[420px] starting:translate-x-1.5 starting:opacity-0"
            >
              {loadingOptions &&
                [0, 1, 2].map((i) => (
                  <div key={i} aria-hidden className="flex h-[52px] items-center gap-3 px-3">
                    <span className="bg-inner h-8 w-8 rounded-[10px]" />
                    <span className="bg-inner h-3 rounded-full" style={{ width: `${46 - i * 9}%` }} />
                  </div>
                ))}
              {groups.map((g) => (
                <div key={`${g.name}-${g.rows[0].i}`} role="group" aria-labelledby={`pg-${g.rows[0].i}`} className="flex flex-col gap-0.5">
                  <div id={`pg-${g.rows[0].i}`} className="text-faint px-3 pt-3 pb-1 text-[12px]">
                    {g.name}
                  </div>
                  {g.rows.map(({ it, i }) => (
                    <Row
                      key={it.key}
                      it={it}
                      i={i}
                      keys={it.actionId ? keysById.get(it.actionId) : undefined}
                      chevron={!!(it.actionId && actionById(it.actionId)?.pick)}
                      selected={i === sel}
                      onHover={() => {
                        if (menu === null) setSel(i);
                      }}
                      onGo={(newTab) => go(it, newTab)}
                      onMenu={() => {
                        setSel(i);
                        setMenu(0);
                      }}
                    />
                  ))}
                </div>
              ))}
              <div role="status" aria-live="polite" className={cn("text-muted px-3 text-sm", status ? "py-4" : "sr-only")}>
                {status ?? `${items.length} ${items.length === 1 ? "result" : "results"}`}
              </div>
            </div>
          )}

          {menu !== null && menuItems.length > 0 && (
            <div
              role="menu"
              aria-label={`Actions for ${current?.label}`}
              className="absolute right-3 bottom-[54px] z-10 flex w-[260px] flex-col gap-0.5 rounded-[16px] border border-[#34342F] bg-[#1C1C1A] p-1.5 shadow-[0_16px_40px_rgba(0,0,0,.55)] transition-[opacity,transform] duration-100 ease-out motion-reduce:transition-none starting:translate-y-1 starting:opacity-0"
            >
              <div className="text-faint truncate px-2.5 pt-1 pb-1.5 text-[12px]">{current?.label}</div>
              {menuItems.map((m, i) => (
                <button
                  key={m.id}
                  type="button"
                  role="menuitem"
                  tabIndex={-1}
                  onMouseMove={() => setMenu(i)}
                  onClick={() => runMenu(m.id)}
                  className={cn("flex h-9 cursor-pointer items-center justify-between gap-3 rounded-[10px] px-2.5 text-left text-[13px]", i === menu ? "bg-chip text-text" : "text-text-soft")}
                >
                  <span className="truncate">{m.label}</span>
                  {m.keys && <Keys keys={m.keys} />}
                </button>
              ))}
            </div>
          )}

          <div className="border-line text-muted hidden h-[46px] shrink-0 items-center gap-4 border-t px-4 text-[12px] sm:flex">
            <span aria-live="polite" className={cn("min-w-0 flex-1 truncate transition-opacity duration-150", flash ? "text-text-soft" : "")}>
              {flash ??
                (view.kind === "record"
                  ? "Enter saves, Backspace removes a key, Esc goes back"
                  : view.kind === "pick"
                    ? "Backspace on an empty field goes back"
                    : "Shift + a module letter starts its shortcuts")}
            </span>
            {view.kind !== "record" && primary && (
              <button type="button" tabIndex={-1} onClick={() => current && go(current)} className="hover:text-text flex cursor-pointer items-center gap-2">
                <span className="text-text-soft">{primary}</span>
                <KeyCap>↵</KeyCap>
              </button>
            )}
            {view.kind === "root" && current && (
              <>
                <span aria-hidden className="bg-line h-4 w-px" />
                <button type="button" tabIndex={-1} onClick={() => setMenu((m) => (m === null ? 0 : null))} className="hover:text-text flex cursor-pointer items-center gap-2">
                  <span>Actions</span>
                  <Keys keys={["mod+k"]} />
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </>
  );
}

/** One row: icon, title (it always wins), subtitle, and the row's shortcut as key caps. */
function Row({
  it,
  i,
  keys,
  chevron,
  selected,
  onHover,
  onGo,
  onMenu,
}: {
  it: Item;
  i: number;
  keys?: Step[];
  chevron: boolean;
  selected: boolean;
  onHover: () => void;
  onGo: (newTab: boolean) => void;
  onMenu: () => void;
}) {
  const Icon = ICONS[it.icon ?? it.group] ?? (it.kind === "action" ? Zap : FileText);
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
      onContextMenu={(e) => {
        if (!it.actionId) return;
        e.preventDefault();
        onMenu();
      }}
      className={cn(
        "flex min-h-[52px] w-full min-w-0 cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-left",
        selected ? "bg-chip text-text" : "text-text-soft",
      )}
    >
      <span className={cn("grid h-8 w-8 shrink-0 place-items-center rounded-[10px]", selected ? "bg-inner text-text" : "text-faint")}>
        <Icon size={15} aria-hidden />
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-[14px] leading-5">
          <Highlight text={it.label} idx={it.idx} />
        </span>
        {it.hint && <span className="text-faint truncate text-[12px] leading-4">{it.hint}</span>}
      </span>
      {keys && (
        <span className="hidden sm:flex">
          <Keys keys={keys} tone={selected ? "bright" : "muted"} />
        </span>
      )}
      {chevron && <ChevronRight size={15} aria-hidden className={cn("shrink-0", selected ? "text-text-soft" : "text-faint")} />}
      {!keys && !chevron && selected && (
        <kbd aria-hidden className="text-muted hidden shrink-0 font-mono text-[11px] sm:inline">
          ↵
        </kbd>
      )}
    </button>
  );
}

/** Launcher items that open the settings modal over the current page (`settings:news.rules`). */
const SETTINGS_HREF = "settings:";

/** Locks page scroll while an overlay is open. The real scroller is #content (VITA-118). */
function lockScroll() {
  const els = [document.body, document.getElementById("content")].filter(Boolean) as HTMLElement[];
  const prev = els.map((el) => el.style.overflow);
  els.forEach((el) => (el.style.overflow = "hidden"));
  return () => els.forEach((el, i) => (el.style.overflow = prev[i]));
}
