"use client";
import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/cn";

/* Layout components for the behavior rules (VITA-118). */

/**
 * Page frame (ux-rules 1.1/1.2, VITA-140). Same left/right edge as the header (`px-edge`), no
 * centered column: narrow content may stop early on the right, never start later on the left.
 * - default: document page, 40 px header to title, 24 px between sections, 64 px bottom
 *   (keeps the dev badge off controls).
 * - `full`: app-like screen with its own panes (Mail, Notes, project board). Fills the content
 *   area; the pane container below the title gets `min-h-0 flex-1`.
 */
export function Page({
  children,
  className,
  full,
}: {
  children: React.ReactNode;
  className?: string;
  full?: boolean;
  /** @deprecated ignored: every page uses the same edge now. */
  wide?: boolean;
}) {
  return (
    <main
      className={cn(
        "px-edge flex w-full min-w-0 flex-col gap-6 pt-10",
        full ? "h-full min-h-0 pb-6" : "pb-16",
        className,
      )}
    >
      {children}
    </main>
  );
}

/**
 * Title row of a page (ux-rules 1.3/1.4): the one `<h1>` on the left, the page's own actions on
 * the right (they never go into the global header), optional one-line summary below
 * (ux-rules 2.4: replaces stat-card rows that repeat overview numbers).
 */
export function PageTitle({
  title,
  actions,
  summary,
  className,
}: {
  title: React.ReactNode;
  actions?: React.ReactNode;
  summary?: React.ReactNode;
  className?: string;
}) {
  return (
    <div data-page-title className={cn("flex shrink-0 flex-col gap-1.5", className)}>
      <div className="flex min-h-10 flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <h1 className="font-display m-0 min-w-0 text-[28px] leading-[1.1] font-medium tracking-[-0.03em] text-balance break-words md:text-[32px]">
          {title}
        </h1>
        {actions && <div className="flex max-w-full min-w-0 flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {summary && <p className="text-muted m-0 text-[13px] leading-snug text-pretty">{summary}</p>}
    </div>
  );
}

/** Cards next to each other share top and bottom. Wraps on narrow screens. */
export function CardRow({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn("flex flex-wrap items-stretch gap-3", className)}>{children}</div>;
}

/**
 * Main card(s) + side detail panel below the page title (`Page full`): one row that fills the rest of
 * the screen, so the main column and the panel share the same top and the same bottom in every state
 * (panel open or not, short or long content, any window height). Nothing in it grows past the screen:
 * the main column and the panel each scroll inside. Give the panel `SIDE_PANEL.inline` (a column
 * next to the cards) or `SIDE_PANEL.overlay` (floats over the right edge of the cards).
 */
export function PanelRow({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div data-panel-row className={cn("relative flex min-h-0 min-w-0 flex-1 items-stretch", className)}>
      {children}
    </div>
  );
}

/** Desktop (md+) placement of a side detail panel inside a `PanelRow`; phones keep their own (bottom sheet). */
export const SIDE_PANEL = {
  /** A card column next to the main column: full row height, content scrolls inside. */
  inline: "md:relative md:inset-auto md:z-auto md:ml-3 md:h-auto md:max-h-none md:w-[400px] md:shrink-0 md:self-stretch",
  /** Floats over the right edge of the row's cards: same top and bottom as them. */
  overlay: "md:absolute md:inset-y-0 md:right-0 md:left-auto md:z-30 md:max-h-none",
} as const;

/**
 * Panels that are one tool (Mail's panes, a board and its detail panel) joined into one surface with 1px seams
 * (Mission theme, docs/design/hallmark-theme.md § 3). Children should be `bg-card` and carry no border or radius.
 */
export function Panels({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={cn("bg-border border-border rounded-card grid gap-px overflow-hidden border", className)}>{children}</div>
  );
}

/**
 * Scrollable list area inside a card: max height, thin scrollbar, fade at the
 * edge that has more content, keyboard focusable, doesn't scroll-chain to the page.
 */
export function ScrollArea({
  maxHeight,
  className,
  children,
  label,
  onEndReached,
}: {
  maxHeight?: number | string;
  className?: string;
  children: React.ReactNode;
  label?: string;
  onEndReached?: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ top: false, bottom: false });

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      const top = el.scrollTop > 2;
      const bottom = el.scrollTop + el.clientHeight < el.scrollHeight - 2;
      setEdges((e) => (e.top === top && e.bottom === bottom ? e : { top, bottom }));
      if (!bottom && onEndReached) onEndReached();
    };
    update();
    el.addEventListener("scroll", update, { passive: true });
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => {
      el.removeEventListener("scroll", update);
      ro.disconnect();
    };
  }, [onEndReached]);

  const fade =
    edges.top && edges.bottom
      ? "scroll-fade-both"
      : edges.bottom
        ? "scroll-fade-bottom"
        : edges.top
          ? "scroll-fade-top"
          : "";

  return (
    <div
      ref={ref}
      tabIndex={0}
      aria-label={label}
      className={cn("min-h-0 overflow-y-auto overscroll-contain pr-1", fade, className)}
      style={{ maxHeight }}
    >
      {children}
    </div>
  );
}

/**
 * Sticky side menu that stays visible; active entry follows the section in view.
 * On phone width it becomes a horizontal pill row.
 */
export function SideNav({
  items,
  scrollRootId = "content",
}: {
  items: { id: string; label: string }[];
  scrollRootId?: string;
}) {
  const [active, setActive] = useState(items[0]?.id);
  // After a click the clicked entry stays selected until that scroll ends (no flicker through
  // the sections in between; a short last section stays selected even if it can't reach the top).
  const lock = useRef<ReturnType<typeof setTimeout> | null>(null);
  const navRef = useRef<HTMLElement>(null);

  // Phone pill row: keep the active pill visible (horizontal scroll only, never the page).
  useEffect(() => {
    const nav = navRef.current;
    const btn = nav?.querySelector<HTMLElement>('[aria-current="true"]');
    if (!nav || !btn || nav.scrollWidth <= nav.clientWidth) return;
    const left = btn.offsetLeft; // the sticky nav is the offsetParent
    if (left < nav.scrollLeft || left + btn.offsetWidth > nav.scrollLeft + nav.clientWidth)
      nav.scrollTo({ left: Math.max(0, left - 16) });
  }, [active]);

  useEffect(() => {
    const root = document.getElementById(scrollRootId);
    const scroller = root ?? document.scrollingElement;
    // Active = the last section whose top has passed a line a third down the visible area.
    // At the very bottom the last sections may never reach that line: highlight the last one then.
    const update = () => {
      if (!scroller || lock.current) return;
      const sections = items.map((i) => document.getElementById(i.id)).filter((el): el is HTMLElement => !!el);
      if (!sections.length) return;
      const top = root ? root.getBoundingClientRect().top : 0;
      const line = top + Math.min(160, scroller.clientHeight / 3);
      const atBottom =
        scroller.scrollHeight > scroller.clientHeight &&
        scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 4;
      let current = sections[0];
      for (const el of sections) if (el.getBoundingClientRect().top <= line) current = el;
      setActive(atBottom ? sections[sections.length - 1].id : current.id);
    };
    update();
    const target = root ?? window;
    target.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => {
      target.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, [items, scrollRootId]);

  const go = (id: string) => {
    if (lock.current) clearTimeout(lock.current);
    lock.current = setTimeout(() => (lock.current = null), 900);
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    document.getElementById(id)?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
    history.replaceState(history.state, "", `#${id}`); // keep the router state
    setActive(id);
  };

  return (
    <nav
      ref={navRef}
      aria-label="Sections"
      className="bg-ground/95 sticky top-0 z-10 -mx-1 flex gap-1 overflow-x-auto px-1 py-2 md:top-10 md:mx-0 md:w-[200px] md:shrink-0 md:flex-col md:self-start md:overflow-visible md:bg-transparent md:p-0"
    >
      {items.map((i) => (
        <button
          key={i.id}
          onClick={() => go(i.id)}
          aria-current={active === i.id ? "true" : undefined}
          className={cn(
            "rounded-inner cursor-pointer border-l-2 px-3 py-2 text-left text-[13px] font-medium whitespace-nowrap transition-colors duration-150",
            active === i.id ? "bg-card-hover border-accent text-text" : "text-muted hover:text-text border-transparent",
          )}
        >
          {i.label}
        </button>
      ))}
    </nav>
  );
}

/**
 * Restores the scroll position of the #content area (not the window) on browser back/forward,
 * and scrolls deep-link hashes (/settings#notifications) inside it (VITA-118 §1).
 * Positions are kept per history entry in sessionStorage.
 */
export function ContentScrollRestorer({ rootId = "content" }: { rootId?: string }) {
  const pathname = usePathname();
  const popped = useRef(false);
  const first = useRef(true);

  useEffect(() => {
    const root = document.getElementById(rootId);
    if (!root) return;
    let raf = 0;
    const save = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        try {
          sessionStorage.setItem(scrollKey(), String(root.scrollTop));
        } catch {
          /* storage unavailable: nothing to restore later */
        }
      });
    };
    const onPop = () => {
      popped.current = true;
      setTimeout(() => restoreContentScroll(root), 0);
    };
    root.addEventListener("scroll", save, { passive: true });
    window.addEventListener("popstate", onPop);
    return () => {
      cancelAnimationFrame(raf);
      root.removeEventListener("scroll", save);
      window.removeEventListener("popstate", onPop);
    };
  }, [rootId]);

  // Each page change: back/forward restores, a fresh navigation starts at the top (or the hash).
  useEffect(() => {
    const root = document.getElementById(rootId);
    if (!root) return;
    if (popped.current) {
      popped.current = false;
      restoreContentScroll(root);
    } else if (location.hash) {
      document.getElementById(decodeURIComponent(location.hash.slice(1)))?.scrollIntoView({ block: "start" });
    } else if (!(first.current && restoreContentScroll(root, true))) root.scrollTop = 0;
    first.current = false;
  }, [pathname, rootId]);
  return null;
}

const scrollKey = () => `content-scroll:${location.pathname}${location.search}`;

/** Restores the saved #content position; `onlyReload` restores only after a page reload. */
function restoreContentScroll(root: HTMLElement, onlyReload = false): boolean {
  if (onlyReload) {
    const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
    if (nav?.type !== "reload" && nav?.type !== "back_forward") return false;
  }
  let y: number | null = null;
  try {
    const v = sessionStorage.getItem(scrollKey());
    y = v == null ? null : Number(v);
  } catch {
    y = null;
  }
  if (y == null || Number.isNaN(y)) return false;
  let tries = 0;
  const target = y;
  const tick = () => {
    root.scrollTop = target;
    // Content may still be streaming in (too short to reach the target yet): retry for a few frames.
    if (root.scrollTop < target - 2 && root.scrollHeight - root.clientHeight < target && tries++ < 30)
      requestAnimationFrame(tick);
  };
  tick();
  return true;
}
