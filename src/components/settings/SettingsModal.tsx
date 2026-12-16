"use client";
// Settings modal (modeled on the Claude Desktop settings dialog). Rendered by the `@settings` slot
// of the app layout while the URL has `?settings=<section>.<row>`; the server renders every
// visible section once and this component shows the selected one, so switching sections is
// instant (the URL is updated with replaceState, no server round trip).
// - Left: search + grouped section list (arrow keys move, Enter opens). Right: the section.
// - Esc, the × and a backdrop click close; ⌘, toggles. Focus is trapped and returns to the opener.
// - Unsaved changes: closing asks (Save and close / Discard / Keep editing), the same rule as the
//   old page's leave guard. Auto-save was not picked because secrets and SMTP need an explicit test.
// - Phones: full-screen sheet, section list first, then the section with a back button.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  AudioLines,
  Bell,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  HardDrive,
  Bot,
  Keyboard,
  KeyRound,
  LayoutGrid,
  Link2,
  Mail,
  Newspaper,
  Plug,
  Search,
  Shield,
  User,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/cn";
import {
  SETTINGS_GROUPS,
  SETTINGS_PARAM,
  parseSettingsTarget,
  searchSettings,
  targetString,
  type SettingsSectionDef,
  type SettingsTarget,
} from "@/lib/settings-sections";
import { PillButton } from "@/components/ui/primitives";
import { SaveBar, unsavedLabel, useSettingsDirty } from "./save-context";
import { CLOSE_SETTINGS_EVENT, OPEN_SETTINGS_EVENT, settingsNav, urlWithSettings } from "./settings-nav";
import { CloseButton, backdropClass, dialogClass } from "./SettingsFrame";

const ICONS: Record<string, LucideIcon> = {
  user: User,
  bell: Bell,
  voice: AudioLines,
  layout: LayoutGrid,
  link: Link2,
  key: KeyRound,
  keyboard: Keyboard,
  plug: Plug,
  shield: Shield,
  news: Newspaper,
  mail: Mail,
  calendar: CalendarDays,
  storage: HardDrive,
  bot: Bot,
};

const GUARD = "__settingsUnsaved"; // history marker of the save-context leave guard

const ActiveCtx = createContext<string | null>(null);

/** One section's content; only the selected one is shown. */
export function SettingsPane({ id, children }: { id: string; children: React.ReactNode }) {
  const active = useContext(ActiveCtx);
  return (
    <div data-settings-pane={id} hidden={active !== id} className="flex flex-col gap-6">
      {children}
    </div>
  );
}

export function SettingsModal({ sections, children }: { sections: SettingsSectionDef[]; children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  const urlParam = search.get(SETTINGS_PARAM);
  // Section switches write the URL with replaceState; this keeps the choice even before (or if)
  // the router's search params catch up. A real navigation (new param) wins again.
  const [override, setOverride] = useState<{ base: string | null; value: string } | null>(null);
  const param = override && override.base === urlParam ? override.value : urlParam;
  const parsed = parseSettingsTarget(param);
  const target: SettingsTarget | null = parsed && sections.some((s) => s.id === parsed.section) ? parsed : null;
  const active = target?.section ?? sections[0]?.id ?? "";
  const activeDef = sections.find((s) => s.id === active);
  // Phones show the list until a section is picked (a deep link opens the section directly).
  const listFirst = !target;

  const dialogRef = useRef<HTMLDivElement>(null);
  const mainRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const alive = useRef(false);
  const [query, setQuery] = useState("");
  const [closing, setClosing] = useState(false);
  const [ask, setAsk] = useState(false);
  const [askError, setAskError] = useState("");
  const [askBusy, setAskBusy] = useState(false);
  const { ids: dirtyIds, saveAll, discard } = useSettingsDirty();
  // What opened the modal (gear, link, ⌘K's previous focus); focused again on close.
  const [opener] = useState(() => (typeof window === "undefined" ? null : settingsNav.opener));

  const baseUrl = useCallback(() => urlWithSettings(pathname, search.toString(), null), [pathname, search]);

  /** Switches section/row in place: replaceState keeps one history entry for the modal. */
  const select = useCallback(
    (t: SettingsTarget | null) => {
      const value = t ? targetString(t) : "";
      setOverride({ base: urlParam, value });
      window.history.replaceState(null, "", urlWithSettings(pathname, search.toString(), value));
    },
    [pathname, search, urlParam],
  );

  // Old links carry the place as a hash (/settings#notifications redirects here with it).
  useEffect(() => {
    const fromHash = parseSettingsTarget(location.hash);
    if (!fromHash || !sections.some((s) => s.id === fromHash.section)) return;
    const t = setTimeout(() => select(fromHash), 0);
    return () => clearTimeout(t);
    // once, on open
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const doClose = useCallback(() => {
    setClosing(true);
    const from = baseUrl();
    const pushed = settingsNav.pushedFrom === from;
    settingsNav.pushedFrom = null;
    if (pushed) router.back();
    else router.replace(from, { scroll: false });
  }, [baseUrl, router]);

  /** After saving or discarding, the leave guard drops its extra history entry; close after that. */
  const closeAfterGuard = useCallback(() => {
    setTimeout(() => {
      if (!history.state?.[GUARD]) return doClose();
      let done = false;
      const go = () => {
        if (done) return;
        done = true;
        window.removeEventListener("popstate", go);
        doClose();
      };
      window.addEventListener("popstate", go);
      setTimeout(go, 400);
    }, 0);
  }, [doClose]);

  const requestClose = useCallback(() => {
    if (closing) return;
    if (dirtyIds.length) {
      setAskError("");
      setAsk(true);
    } else doClose();
  }, [closing, dirtyIds.length, doClose, setAsk, setAskError]);

  // ⌘, (controller) and "open settings" while already open.
  useEffect(() => {
    const onClose = () => requestClose();
    const onOpen = (e: Event) => {
      const t = parseSettingsTarget((e as CustomEvent<{ target?: string }>).detail?.target);
      if (t) select(t);
    };
    window.addEventListener(CLOSE_SETTINGS_EVENT, onClose);
    window.addEventListener(OPEN_SETTINGS_EVENT, onOpen);
    return () => {
      window.removeEventListener(CLOSE_SETTINGS_EVENT, onClose);
      window.removeEventListener(OPEN_SETTINGS_EVENT, onOpen);
    };
  }, [requestClose, select]);

  // Scroll lock on the page behind, first focus, focus back to the opener on close.
  useEffect(() => {
    alive.current = true;
    const els = [document.body, document.getElementById("content")].filter(Boolean) as HTMLElement[];
    const prev = els.map((el) => el.style.overflow);
    els.forEach((el) => (el.style.overflow = "hidden"));
    if (window.matchMedia("(min-width: 768px)").matches) searchRef.current?.focus();
    else dialogRef.current?.focus();
    return () => {
      els.forEach((el, i) => (el.style.overflow = prev[i]));
      alive.current = false;
      setTimeout(() => {
        // (Dev StrictMode re-runs this effect while the dialog stays mounted: keep focus then.)
        if (alive.current) return;
        settingsNav.opener = null;
        if (opener?.isConnected) opener.focus();
      }, 0);
    };
  }, [opener]);

  // New section: start at the top; with a row, scroll it into view and highlight it. Sections stream
  // in, so the row may appear a moment later.
  const rowKey = target ? targetString(target) : "";
  useEffect(() => {
    const main = mainRef.current;
    if (!main) return;
    const row = target?.row ? activeDef?.rows.find((r) => r.id === target.row) : undefined;
    if (!row) {
      main.scrollTop = 0;
      return;
    }
    let tries = 0;
    let timer: ReturnType<typeof setTimeout>;
    const find = () => {
      const pane = main.querySelector<HTMLElement>(`[data-settings-pane="${active}"]`);
      const el = pane?.querySelector<HTMLElement>(`#${CSS.escape(row.anchor)}`);
      if (!el) {
        if (tries++ < 30) timer = setTimeout(find, 100);
        return;
      }
      const top = el.getBoundingClientRect().top - main.getBoundingClientRect().top + main.scrollTop - 16;
      main.scrollTo({ top: Math.max(0, top), behavior: tries ? "auto" : "smooth" });
      flash = highlight(el);
    };
    let flash: Animation | null = null;
    find();
    return () => {
      clearTimeout(timer);
      flash?.cancel();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rowKey, active]);

  const results = useMemo(() => searchSettings(query, sections), [query, sections]);

  const pick = (t: SettingsTarget) => {
    select(t);
    // Keyboard: move into the section so Tab continues there.
    requestAnimationFrame(() => mainRef.current?.focus({ preventScroll: true }));
  };

  // Section list keyboard: ↑/↓ move between entries, Home/End jump; the search field's ↓ enters.
  const onNavKey = (e: React.KeyboardEvent) => {
    const items = [...(dialogRef.current?.querySelectorAll<HTMLElement>("[data-nav-item]") ?? [])];
    const i = items.indexOf(document.activeElement as HTMLElement);
    let next = -1;
    if (e.key === "ArrowDown") next = Math.min(items.length - 1, i + 1);
    else if (e.key === "ArrowUp") next = i <= 0 ? -1 : i - 1;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = items.length - 1;
    else return;
    e.preventDefault();
    if (next === -1) searchRef.current?.focus();
    else items[next]?.focus();
  };

  // Esc on the window, so it works wherever focus is. Nested dialogs (connection guides) stop
  // their own Esc in the capture phase; the ⌘K palette marks it handled.
  useEffect(() => {
    const onEsc = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (ask) {
        e.preventDefault();
        setAsk(false);
        return;
      }
      // An open popover or dialog inside a section (info tips, mail box editor) closes first.
      if (dialogRef.current?.querySelector("[role=dialog],[role=tooltip],[role=menu],[role=listbox]")) return;
      e.preventDefault();
      if (query && document.activeElement === searchRef.current) setQuery("");
      else requestClose();
    };
    window.addEventListener("keydown", onEsc);
    return () => window.removeEventListener("keydown", onEsc);
  }, [ask, query, requestClose]);

  // Focus trap: focus that lands on the page behind comes back into the dialog (other overlays such
  // as the ⌘K palette keep theirs).
  useEffect(() => {
    const onFocus = (e: FocusEvent) => {
      const t = e.target as HTMLElement | null;
      const d = dialogRef.current;
      if (!d || !t || d.contains(t) || t.closest("[role=dialog],[role=alertdialog]")) return;
      d.focus();
    };
    document.addEventListener("focusin", onFocus);
    return () => document.removeEventListener("focusin", onFocus);
  }, []);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== "Tab" || !dialogRef.current) return;
    const f = [
      ...dialogRef.current.querySelectorAll<HTMLElement>(
        "a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])",
      ),
    ].filter((el) => el.offsetParent !== null || el === document.activeElement);
    if (!f.length) return;
    const first = f[0];
    const last = f[f.length - 1];
    if (e.shiftKey && (document.activeElement === first || document.activeElement === dialogRef.current)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };

  // A plain link to another settings place on this page switches in place (no navigation).
  const onLinkClick = (e: React.MouseEvent) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = (e.target as HTMLElement).closest("a");
    if (!a?.href || (a.target && a.target !== "_self")) return;
    const url = new URL(a.href, location.href);
    if (url.origin !== location.origin || url.pathname !== pathname || !url.searchParams.has(SETTINGS_PARAM)) return;
    e.preventDefault();
    e.stopPropagation();
    pick(parseSettingsTarget(url.searchParams.get(SETTINGS_PARAM)) ?? { section: active });
  };

  const saveAndClose = async () => {
    setAskBusy(true);
    const failure = await saveAll();
    setAskBusy(false);
    if (failure) {
      setAskError(failure.error);
      return;
    }
    setAsk(false);
    closeAfterGuard();
  };
  const discardAndClose = () => {
    discard();
    setAsk(false);
    closeAfterGuard();
  };

  if (closing) return null;

  const navItem = (s: SettingsSectionDef) => {
    const Icon = ICONS[s.icon] ?? LayoutGrid;
    const current = s.id === active;
    return (
      <li key={s.id}>
        <button
          type="button"
          data-nav-item=""
          aria-current={current ? "page" : undefined}
          onClick={() => pick({ section: s.id })}
          className={cn(
            "rounded-inner flex min-h-10 w-full cursor-pointer items-center gap-3 border-l-2 px-3 py-2 text-left text-[14px] transition-colors duration-150",
            current
              ? "md:bg-card-hover md:border-accent text-text border-transparent"
              : "text-text-soft hover:bg-card-hover hover:text-text border-transparent",
          )}
        >
          <Icon size={17} className={cn("shrink-0", current ? "text-text" : "text-muted")} aria-hidden />
          <span className="min-w-0 flex-1 truncate">{s.name}</span>
          <ChevronRight size={16} className="text-faint shrink-0 md:hidden" aria-hidden />
        </button>
      </li>
    );
  };

  const nav = (
    <nav aria-label="Settings sections" onKeyDown={onNavKey} className="flex min-h-0 flex-1 flex-col">
      <div className="px-3 pt-3 pb-2">
        <label data-field="" className="bg-inner border-border hover:border-border-strong rounded-inner flex h-9 items-center gap-2 border px-3 transition-colors duration-150">
          <Search size={16} className="text-muted shrink-0" aria-hidden />
          <span className="sr-only">Search settings</span>
          <input
            ref={searchRef}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && results[0]) {
                e.preventDefault();
                pick({ section: results[0].section.id, row: results[0].row?.id });
                setQuery("");
              }
            }}
            placeholder="Search settings…"
            autoComplete="off"
            spellCheck={false}
            className="placeholder:text-faint min-w-0 flex-1 bg-transparent text-[14px] outline-none focus-visible:outline-none"
          />
        </label>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-4">
        {query ? (
          results.length ? (
            <ul className="m-0 flex list-none flex-col gap-0.5 p-0" aria-label="Matching settings">
              {results.map(({ section: s, row: r }) => {
                const Icon = ICONS[s.icon] ?? LayoutGrid;
                return (
                  <li key={`${s.id}.${r?.id ?? ""}`}>
                    <button
                      type="button"
                      data-nav-item=""
                      onClick={() => {
                        pick({ section: s.id, row: r?.id });
                        setQuery("");
                      }}
                      className="text-text-soft hover:bg-card-hover hover:text-text rounded-inner flex w-full cursor-pointer items-center gap-3 px-3 py-2 text-left transition-colors duration-150"
                    >
                      <Icon size={17} className="text-muted shrink-0" aria-hidden />
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="truncate text-[14px]">{r ? r.label : s.name}</span>
                        <span className="text-muted truncate text-[12px]">{r ? s.name : s.hint}</span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="text-muted m-0 px-3 py-2 text-[13px]" role="status">
              No setting matches “{query}”.
            </p>
          )
        ) : (
          SETTINGS_GROUPS.map((g, gi) => {
            const list = sections.filter((s) => s.group === g.id);
            if (!list.length) return null;
            return (
              <div key={g.id} className={cn("flex flex-col", gi > 0 && "border-line mt-2 border-t pt-2")}>
                <h3 className="text-muted m-0 px-3 pt-2 pb-1 text-[12px] font-medium">{g.label}</h3>
                <ul className="m-0 flex list-none flex-col gap-0.5 p-0">{list.map(navItem)}</ul>
              </div>
            );
          })
        )}
      </div>
    </nav>
  );

  return (
    <div className={backdropClass} onMouseDown={(e) => e.target === e.currentTarget && requestClose()}>
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-title"
        tabIndex={-1}
        onKeyDown={onKeyDown}
        onClickCapture={onLinkClick}
        className={cn(dialogClass, "outline-none")}
      >
        <div className="border-line flex h-16 shrink-0 items-center gap-2 border-b px-3 md:px-6">
          {!listFirst && (
            <button
              type="button"
              onClick={() => select(null)}
              aria-label="All settings"
              title="All settings"
              className="text-muted hover:text-text hover:bg-card-hover grid size-9 shrink-0 rounded-full cursor-pointer place-items-center transition-colors duration-150 md:hidden"
            >
              <ChevronLeft size={20} aria-hidden />
            </button>
          )}
          <h2
            id="settings-title"
            className={cn(
              "m-0 min-w-0 flex-1 truncate text-[17px] font-medium",
              listFirst ? "pl-2 md:pl-0" : "md:pl-0",
            )}
          >
            <span className={cn(!listFirst && "hidden md:inline")}>Settings</span>
            {!listFirst && <span className="md:hidden">{activeDef?.name}</span>}
          </h2>
          <CloseButton onClick={requestClose} />
        </div>

        <div className="flex min-h-0 flex-1">
          <div
            className={cn(
              "border-line min-h-0 w-full flex-col md:flex md:w-[260px] md:shrink-0 md:border-r",
              listFirst ? "flex" : "hidden",
            )}
          >
            {nav}
          </div>
          <div className={cn("min-h-0 min-w-0 flex-1 flex-col", listFirst ? "hidden md:flex" : "flex")}>
            <div
              ref={mainRef}
              tabIndex={-1}
              aria-label={activeDef?.name}
              className="settings-pane min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pt-6 pb-10 outline-none focus-visible:outline-none md:px-8"
            >
              <h3 className="font-display m-0 hidden pb-5 text-[20px] leading-tight font-medium tracking-[-0.02em] md:block">
                {activeDef?.name}
              </h3>
              <ActiveCtx.Provider value={active}>{children}</ActiveCtx.Provider>
            </div>
            <SaveFooter />
          </div>
        </div>

        {ask && (
          <div
            className="bg-scrim absolute inset-0 z-10 grid place-items-center p-4"
            onMouseDown={(e) => e.target === e.currentTarget && setAsk(false)}
          >
            <div
              role="alertdialog"
              aria-modal="true"
              aria-labelledby="settings-ask-title"
              aria-describedby="settings-ask-text"
              className="bg-overlay border-border-strong rounded-card shadow-overlay flex w-full max-w-[420px] flex-col gap-4 border p-6"
            >
              <h3 id="settings-ask-title" className="m-0 text-[17px] font-medium">
                Save your changes?
              </h3>
              <p id="settings-ask-text" className="text-muted m-0 text-[13px] leading-snug">
                {unsavedLabel(dirtyIds)}. Closing without saving drops them.
              </p>
              {askError && (
                <p role="alert" className="text-bad m-0 text-[13px]">
                  {askError}
                </p>
              )}
              <div className="flex flex-wrap justify-end gap-2">
                <PillButton size="sm" variant="ghost" onClick={() => setAsk(false)} autoFocus>
                  Keep editing
                </PillButton>
                <PillButton size="sm" variant="outline" onClick={discardAndClose}>
                  Discard
                </PillButton>
                <PillButton size="sm" variant="primary" onClick={saveAndClose} disabled={askBusy}>
                  {askBusy ? "Saving…" : "Save and close"}
                </PillButton>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/** Save control at the bottom of the section pane; only there while it has something to say. */
function SaveFooter() {
  return (
    <div className="border-line flex shrink-0 justify-end border-t px-5 py-3 md:px-8 [&:has(>[data-savebar]:empty)]:hidden">
      <SaveBar floating={false} />
    </div>
  );
}

/**
 * A short accent ring around a deep-linked row so the eye finds it. Web Animations instead of a
 * data attribute: the row may still be hydrating (sections stream in), and an attribute React
 * did not render would be reported as a hydration mismatch.
 */
function highlight(el: HTMLElement): Animation | null {
  if (typeof el.animate !== "function" || matchMedia("(prefers-reduced-motion: reduce)").matches) return null;
  const css = getComputedStyle(document.documentElement);
  const card = css.getPropertyValue("--color-card").trim() || "transparent";
  const accent = css.getPropertyValue("--color-accent").trim() || "currentColor";
  const on = `0 0 0 6px ${card}, 0 0 0 8px ${accent}`;
  const off = "0 0 0 6px transparent, 0 0 0 8px transparent";
  const radius = getComputedStyle(el).borderRadius === "0px" ? "12px" : getComputedStyle(el).borderRadius;
  return el.animate(
    [
      { boxShadow: on, borderRadius: radius, offset: 0 },
      { boxShadow: on, borderRadius: radius, offset: 0.45 },
      { boxShadow: off, borderRadius: radius, offset: 1 },
    ],
    { duration: 2600, easing: "ease-out" },
  );
}
