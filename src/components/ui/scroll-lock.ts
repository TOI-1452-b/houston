/**
 * Locks page scroll while an overlay is open (VITA-118). The real scroller is `#content`, plus the
 * body. Ref-counted, so nested overlays (palette over a dialog, a dialog over settings) keep the
 * lock until the last one closes, and the original overflow comes back exactly once (QA SHELL-9).
 * Call from an effect (never during render) and return the unlock function as the cleanup.
 */
let count = 0;
let saved: { el: HTMLElement; overflow: string }[] = [];

export function lockContentScroll(): () => void {
  if (typeof document === "undefined") return () => {};
  if (count === 0) {
    const els = [document.body, document.getElementById("content")].filter(Boolean) as HTMLElement[];
    saved = els.map((el) => ({ el, overflow: el.style.overflow }));
    els.forEach((el) => (el.style.overflow = "hidden"));
  }
  count++;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    count = Math.max(0, count - 1);
    if (count === 0) {
      saved.forEach(({ el, overflow }) => (el.style.overflow = overflow));
      saved = [];
    }
  };
}
