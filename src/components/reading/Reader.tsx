"use client";
// PDF reader (VITA-101): pdf.js loads the file through the Range-enabled route, page by page.
// Position is saved on every page change (debounced) and restored on open, also across devices.
// A page that stays open >= 20 s counts as read for streak and goal.
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist";
import { cn } from "@/lib/cn";
import { addHighlightAction, recordPageRead, savePosition, togglePin } from "@/app/(app)/reading/actions";
import styles from "./reader.module.css";
import { PageSkeleton } from "./ReaderSkeleton";
import { PillButton } from "@/components/ui/primitives";

type ReaderBook = {
  id: number;
  title: string;
  author: string | null;
  pages: number | null;
  pinned: boolean;
  finished?: boolean;
  textStatus: string;
  sizeBytes: number | null;
};

const READ_AFTER_MS = 20_000;
const CHUNK = 256 * 1024;
const SAVE_DEBOUNCE_MS = 600;
const ZOOMS = [0.6, 0.75, 0.9, 1, 1.15, 1.3, 1.5, 1.75, 2, 2.5];

let pdfjsPromise: Promise<typeof import("pdfjs-dist")> | null = null;
function loadPdfjs() {
  if (!pdfjsPromise)
    pdfjsPromise = import("pdfjs-dist").then((m) => {
      m.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
      return m;
    });
  return pdfjsPromise;
}

export function Reader({
  book,
  initialPage,
  savedAt,
  onOpenSettings,
}: {
  book: ReaderBook;
  initialPage: number;
  savedAt: string | null;
  onOpenSettings?: () => void;
}) {
  const router = useRouter();
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState(book.pages ?? 0);
  const [page, setPage] = useState(initialPage);
  const [zoomIdx, setZoomIdx] = useState(3);
  const [saved, setSaved] = useState(savedAt);
  const [error, setError] = useState<string | null>(null);
  // Bumped by "Try again": reloads the document from scratch.
  const [attempt, setAttempt] = useState(0);
  // The page currently on the canvas (null until the first render finished): shows the skeleton meanwhile.
  const [shown, setShown] = useState<number | null>(null);
  const [sel, setSel] = useState<{ text: string; x: number; y: number } | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [pinned, setPinned] = useState(book.pinned);

  const wrap = useRef<HTMLDivElement>(null);
  const pageBox = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const textRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);

  // Load the document via Range requests (no full download before the first page).
  useEffect(() => {
    let cancelled = false;
    let loaded: PDFDocumentProxy | null = null;
    const url = `/api/reading/books/${book.id}/file`;
    const ctrl = new AbortController();
    const fetchRange = async (begin: number, end: number) => {
      const r = await fetch(url, { headers: { range: `bytes=${begin}-${end - 1}` }, signal: ctrl.signal });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return new Uint8Array(await r.arrayBuffer());
    };
    loadPdfjs()
      .then(async (pdfjs) => {
        // Our own range transport: the size is known from the DB, so pdf.js never needs the whole file
        // (and doesn't depend on Content-Length, which streamed responses don't carry).
        if (!book.sizeBytes) return pdfjs.getDocument({ url }).promise;
        const size = book.sizeBytes;
        const initial = await fetchRange(0, Math.min(size, CHUNK));
        const transport = new pdfjs.PDFDataRangeTransport(size, initial);
        transport.requestDataRange = (begin: number, end: number) => {
          fetchRange(begin, end)
            .then((chunk) => transport.onDataRange(begin, chunk))
            .catch(() => {});
        };
        return pdfjs.getDocument({ range: transport, rangeChunkSize: CHUNK, disableAutoFetch: true, disableStream: true }).promise;
      })
      .then((d) => {
        loaded = d;
        if (cancelled) return d.loadingTask.destroy();
        setDoc(d);
        setNumPages(d.numPages);
        setPage((p) => Math.min(Math.max(1, p), d.numPages));
      })
      .catch((e) => !cancelled && setError(e instanceof Error ? e.message : "Unknown error"));
    return () => {
      cancelled = true;
      ctrl.abort();
      void loaded?.loadingTask.destroy();
    };
  }, [book.id, book.sizeBytes, attempt]);

  const retry = () => {
    setError(null);
    setDoc(null);
    setShown(null);
    setAttempt((a) => a + 1);
  };

  // Track the available width for "fit width" rendering.
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const inner = () => {
      const cs = getComputedStyle(el);
      return el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    };
    const ro = new ResizeObserver(() => setWidth(inner()));
    ro.observe(el);
    setWidth(inner());
    return () => ro.disconnect();
  }, []);

  // Render the current page: canvas + text layer.
  useEffect(() => {
    if (!doc || !width) return;
    let task: RenderTask | null = null;
    let cancelled = false;
    (async () => {
      const pdfjs = await loadPdfjs();
      const p = await doc.getPage(page);
      if (cancelled) return;
      const base = p.getViewport({ scale: 1 });
      const fit = Math.min((width - 2) / base.width, 1.6);
      const scale = fit * ZOOMS[zoomIdx];
      const vp = p.getViewport({ scale });
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const canvas = canvasRef.current!;
      canvas.width = Math.floor(vp.width * dpr);
      canvas.height = Math.floor(vp.height * dpr);
      canvas.style.width = `${Math.floor(vp.width)}px`;
      canvas.style.height = `${Math.floor(vp.height)}px`;
      const box = pageBox.current!;
      box.style.width = `${Math.floor(vp.width)}px`;
      box.style.height = `${Math.floor(vp.height)}px`;
      box.style.setProperty("--scale-factor", String(scale));
      box.style.setProperty("--total-scale-factor", String(scale));
      task = p.render({ canvas, viewport: vp, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined });
      await task.promise;
      if (cancelled) return;
      const tl = textRef.current!;
      tl.replaceChildren();
      const layer = new pdfjs.TextLayer({ textContentSource: p.streamTextContent(), container: tl, viewport: vp });
      await layer.render();
      if (!cancelled) setShown(page);
    })().catch((e) => {
      if (!cancelled && (e as { name?: string })?.name !== "RenderingCancelledException") setError(String(e?.message ?? e));
    });
    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [doc, page, width, zoomIdx]);

  // Save position (debounced) on every page change. Opening a book never writes.
  const lastSaved = useRef(initialPage);
  useEffect(() => {
    if (page === lastSaved.current) return;
    const t = setTimeout(async () => {
      const r = await savePosition(book.id, page);
      if (r.ok && r.data) {
        lastSaved.current = r.data.page;
        setSaved(r.data.savedAt);
        // The page summary and goal panel use the saved position: keep them in step with the reader.
        router.refresh();
      }
    }, SAVE_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [page, book.id, router]);

  // Count a page as read after it stayed open 20 s (only while the tab is visible).
  useEffect(() => {
    if (!doc) return;
    let t: ReturnType<typeof setTimeout> | null = null;
    const arm = () => {
      if (t) clearTimeout(t);
      t = document.visibilityState === "visible" ? setTimeout(() => void recordPageRead(book.id, page), READ_AFTER_MS) : null;
    };
    arm();
    document.addEventListener("visibilitychange", arm);
    return () => {
      if (t) clearTimeout(t);
      document.removeEventListener("visibilitychange", arm);
    };
  }, [doc, page, book.id]);

  const go = useCallback((delta: number) => setPage((p) => Math.min(Math.max(1, p + delta), numPages || p + delta)), [numPages]);

  // Keyboard: arrows turn pages (not while typing).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest("input, textarea, select, [contenteditable], dialog")) return;
      if (e.key === "ArrowRight" || e.key === "PageDown") {
        e.preventDefault();
        go(1);
      } else if (e.key === "ArrowLeft" || e.key === "PageUp") {
        e.preventDefault();
        go(-1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [go]);

  // Text selection inside the page -> "Save highlight".
  useEffect(() => {
    const onUp = () => {
      const s = window.getSelection();
      const text = s?.toString().trim() ?? "";
      if (!text || !s?.rangeCount || !textRef.current?.contains(s.anchorNode)) return setSel(null);
      const r = s.getRangeAt(0).getBoundingClientRect();
      const host = wrap.current!.getBoundingClientRect();
      setSel({ text, x: r.left - host.left + r.width / 2, y: r.top - host.top });
    };
    document.addEventListener("mouseup", onUp);
    document.addEventListener("keyup", onUp);
    return () => {
      document.removeEventListener("mouseup", onUp);
      document.removeEventListener("keyup", onUp);
    };
  }, []);

  const saveHighlight = async () => {
    if (!sel) return;
    const r = await addHighlightAction(book.id, page, sel.text);
    window.getSelection()?.removeAllRanges();
    setSel(null);
    flash(r.ok ? "Highlight saved" : r.error);
    router.refresh();
  };

  const flash = (m: string) => {
    setNote(m);
    setTimeout(() => setNote(null), 2200);
  };

  const pin = async () => {
    const next = !pinned;
    setPinned(next);
    const r = await togglePin(book.id, next);
    if (!r.ok) {
      setPinned(!next);
      flash(r.error);
    } else router.refresh();
  };

  const loading = !error && shown === null;
  return (
    <section
      aria-label="PDF viewer"
      aria-busy={loading}
      className="bg-card border-border rounded-card flex min-w-0 flex-[3_1_540px] flex-col gap-4 border px-4 py-4 sm:px-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        {/* The title keeps at least ~12rem; below that the toolbar moves to its own row (ux-rules 3.5). */}
        <span className="flex min-w-[min(100%,12rem)] flex-1 basis-48 flex-col">
          <span className="flex min-w-0 items-baseline gap-2">
            <span className="line-clamp-2 min-w-0 text-[17px] leading-snug font-medium tracking-[-0.02em]" title={book.title}>
              {book.title}
            </span>
            {book.finished && <span className="bg-ok-soft border-ok/40 text-ok rounded-chip shrink-0 border px-2 py-0.5 text-[12px] font-medium">Finished</span>}
          </span>
          {book.author && (
            <span className="lbl truncate" title={book.author}>
              {book.author}
            </span>
          )}
        </span>
        <span role="toolbar" aria-label="Reader" className="flex shrink-0 flex-nowrap items-center gap-1">
          <RoundBtn label="Previous page" shortcut="ArrowLeft" onClick={() => go(-1)} disabled={page <= 1}>
            <Icon d="M15 6l-6 6 6 6" />
          </RoundBtn>
          <span className="num px-1 font-mono text-[13px]" aria-live="polite">
            <PageInput key={page} page={page} max={numPages} onGo={setPage} /> / {numPages || "…"}
          </span>
          <RoundBtn label="Next page" shortcut="ArrowRight" onClick={() => go(1)} disabled={!!numPages && page >= numPages}>
            <Icon d="M9 6l6 6-6 6" />
          </RoundBtn>
          <RoundBtn label="Zoom out" onClick={() => setZoomIdx((z) => Math.max(0, z - 1))} disabled={zoomIdx === 0}>
            <Icon d="M6 12h12" />
          </RoundBtn>
          <RoundBtn
            label="Zoom in"
            onClick={() => setZoomIdx((z) => Math.min(ZOOMS.length - 1, z + 1))}
            disabled={zoomIdx === ZOOMS.length - 1}
          >
            <Icon d="M6 12h12M12 6v12" />
          </RoundBtn>
          <RoundBtn label={pinned ? "Unpin this book" : "Pin this book"} onClick={pin} pressed={pinned}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill={pinned ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
              <path d="M8 3h8l-1 6 3 4H6l3-4z" />
              <path d="M12 13v8" />
            </svg>
          </RoundBtn>
          {onOpenSettings && (
            <RoundBtn label="Book settings" onClick={onOpenSettings}>
              <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <circle cx="5" cy="12" r="1.6" />
                <circle cx="12" cy="12" r="1.6" />
                <circle cx="19" cy="12" r="1.6" />
              </svg>
            </RoundBtn>
          )}
        </span>
      </div>

      <div ref={wrap} className={cn(styles.sheet, "border-line rounded-inner relative overflow-auto border px-3 py-6 sm:px-6 sm:py-8")}>
        {error ? (
          <div role="alert" className="flex flex-col items-center gap-3 px-4 py-16 text-center">
            <span className="text-sm">Couldn&apos;t open this PDF.</span>
            <span className="text-muted max-w-[46ch] text-xs break-words">
              Check your connection and try again. If it keeps failing, upload the file again. ({error})
            </span>
            <PillButton size="sm" onClick={retry}>
              Try again
            </PillButton>
          </div>
        ) : (
          <>
            {loading && <PageSkeleton text={`Loading page ${page}…`} />}
            <div ref={pageBox} className={cn(styles.page, loading && "hidden")}>
              <canvas ref={canvasRef} aria-label={`Page ${shown ?? page}`} />
              <div ref={textRef} className="textLayer" />
            </div>
          </>
        )}
        {sel && (
          <button
            onMouseDown={(e) => e.preventDefault()}
            onClick={saveHighlight}
            className="bg-card border-border-strong text-text hover:bg-card-hover shadow-overlay absolute z-10 h-8 rounded-full -translate-x-1/2 -translate-y-[calc(100%+8px)] cursor-pointer border px-3 text-[12px] font-medium transition-colors duration-150"
            style={{ left: sel.x, top: sel.y }}
          >
            Save highlight
          </button>
        )}
        {note && (
          <div role="status" className="bg-card border-border-strong text-text shadow-overlay absolute bottom-3 rounded-full left-1/2 -translate-x-1/2 border px-3 py-1.5 text-[12px]">
            {note}
          </div>
        )}
      </div>
      {(saved || book.textStatus === "pending") && (
        <p className="text-muted m-0 -mt-1 text-xs" aria-live="polite">
          {book.textStatus === "pending" ? "Extracting text for search and summaries…" : `Position saved at ${saved}`}
        </p>
      )}
    </section>
  );
}

function Icon({ d }: { d: string }) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

/** Icon-only toolbar button: `aria-label` for screen readers, the same text as tooltip (ux-rules 4.6). */
function RoundBtn({
  label,
  shortcut,
  onClick,
  disabled,
  pressed,
  hideOnPhone,
  children,
}: {
  label: string;
  shortcut?: "ArrowLeft" | "ArrowRight";
  onClick: () => void;
  disabled?: boolean;
  pressed?: boolean;
  /** Phones zoom with pinch; these buttons would make the toolbar wrap (ux-rules 4.6). */
  hideOnPhone?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-keyshortcuts={shortcut}
      title={shortcut ? `${label} (${shortcut === "ArrowLeft" ? "left" : "right"} arrow key)` : label}
      aria-pressed={pressed}
      onClick={onClick}
      disabled={disabled}
      className={cn(
        hideOnPhone ? "hidden sm:grid" : "grid",
        "text-text-soft hover:text-text hover:bg-card-hover aria-pressed:bg-chip aria-pressed:text-accent-text h-9 w-9 rounded-full cursor-pointer place-items-center transition-colors duration-150 active:translate-y-px disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent",
      )}
    >
      {children}
    </button>
  );
}

function PageInput({ page, max, onGo }: { page: number; max: number; onGo: (p: number) => void }) {
  const [v, setV] = useState(String(page));
  const commit = () => {
    const n = Number(v);
    if (Number.isFinite(n) && n >= 1 && (!max || n <= max)) onGo(Math.round(n));
    else setV(String(page));
  };
  return (
    <input
      aria-label="Page"
      inputMode="numeric"
      value={v}
      onChange={(e) => setV(e.target.value.replace(/\D/g, ""))}
      onBlur={commit}
      onKeyDown={(e) => e.key === "Enter" && (e.currentTarget.blur(), commit())}
      className="hover:bg-chip focus:bg-inner rounded-chip w-[4ch] bg-transparent text-right font-mono transition-colors duration-150"
      style={{ width: `${Math.max(2, String(max || page).length) + 1}ch` }}
    />
  );
}
