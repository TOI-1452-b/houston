"use client";
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";

/* Layout components for the behavior rules (VITA-118). */

/** Main content column inside the scrolling content area. */
export function Page({ children, className, wide }: { children: React.ReactNode; className?: string; wide?: boolean }) {
  return (
    <main
      className={cn(
        "mx-auto flex w-full flex-col gap-6 px-[clamp(20px,5vw,64px)] pt-10 pb-20",
        wide ? "max-w-[1440px]" : "max-w-[1200px]",
        className,
      )}
    >
      {children}
    </main>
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
    const obs = new IntersectionObserver(
      (entries) => {
        const vis = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (vis[0]) setActive(vis[0].target.id);
      },
      { root, rootMargin: "0px 0px -60% 0px" },
    );
    items.forEach((i) => {
      const el = document.getElementById(i.id);
      if (el) obs.observe(el);
    });
    return () => obs.disconnect();
  }, [items, scrollRootId]);

  const go = (id: string) => {
    document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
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
