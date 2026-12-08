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
    <main className={cn("px-edge flex w-full min-w-0 flex-col gap-6 pt-10", full ? "h-full min-h-0 pb-6" : "pb-16", className)}>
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
        <h1 className="font-display m-0 min-w-0 text-[28px] leading-[1.15] font-light tracking-[-0.02em] text-balance break-words md:text-[32px]">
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
  return <div className={cn("flex flex-wrap items-stretch gap-4", className)}>{children}</div>;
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
    edges.top && edges.bottom ? "scroll-fade-both" : edges.bottom ? "scroll-fade-bottom" : edges.top ? "scroll-fade-top" : "";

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

  useEffect(() => {
    const root = document.getElementById(scrollRootId);
    // At the very bottom the last section may never reach the top band: highlight it then.
    const atBottom = () => {
      const el = root ?? document.scrollingElement;
      return !!el && el.scrollHeight > el.clientHeight && el.scrollTop + el.clientHeight >= el.scrollHeight - 4;
    };
    const last = items[items.length - 1];
    const obs = new IntersectionObserver(
      (entries) => {
        if (atBottom() && last && document.getElementById(last.id)) return setActive(last.id);
        const vis = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (vis[0]) setActive(vis[0].target.id);
      },
      { root, rootMargin: "0px 0px -60% 0px" },
    );
    items.forEach((i) => {
      const el = document.getElementById(i.id);
      if (el) obs.observe(el);
    });
    const onScroll = () => {
      if (atBottom() && last && document.getElementById(last.id)) setActive(last.id);
    };
    (root ?? window).addEventListener("scroll", onScroll, { passive: true });
    return () => {
      obs.disconnect();
      (root ?? window).removeEventListener("scroll", onScroll);
    };
  }, [items, scrollRootId]);

  const go = (id: string) => {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    document.getElementById(id)?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
    history.replaceState(null, "", `#${id}`);
    setActive(id);
  };

  return (
    <nav
      aria-label="Sections"
      className="bg-ground/95 sticky top-0 z-10 -mx-1 flex gap-1 overflow-x-auto px-1 py-2 md:top-10 md:mx-0 md:w-[200px] md:shrink-0 md:flex-col md:self-start md:overflow-visible md:bg-transparent md:p-0"
    >
      {items.map((i) => (
        <button
          key={i.id}
          onClick={() => go(i.id)}
          aria-current={active === i.id ? "true" : undefined}
          className={cn(
            "cursor-pointer rounded-full px-3.5 py-2 text-left text-[13px] whitespace-nowrap transition-colors md:rounded-xl",
            active === i.id ? "bg-inner text-text" : "text-muted hover:text-text",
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
    if (root.scrollTop < target - 2 && root.scrollHeight - root.clientHeight < target && tries++ < 30) requestAnimationFrame(tick);
  };
  tick();
  return true;
}
