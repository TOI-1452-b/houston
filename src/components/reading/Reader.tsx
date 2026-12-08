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

type ReaderBook = {
  id: number;
  title: string;
  author: string | null;
  pages: number | null;
  pinned: boolean;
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
      .catch((e) => !cancelled && setError(e instanceof Error ? e.message : "Could not open the PDF."));
    return () => {
      cancelled = true;
      ctrl.abort();
      void loaded?.loadingTask.destroy();
    };
  }, [book.id, book.sizeBytes]);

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
      }
    }, SAVE_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [page, book.id]);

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

  return (
    <section aria-label="PDF viewer" className="bg-card border-border flex min-w-0 flex-[3_1_540px] flex-col gap-4 rounded-[24px] border px-7 py-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="flex min-w-0 flex-col">
          <span className="truncate text-[17px]">{book.title}</span>
          <span className="lbl flex min-w-0 gap-1.5 whitespace-nowrap">
            <span className="truncate">{book.author ?? "Unknown author"}</span>
            {saved && <span className="shrink-0">· position saved {saved}</span>}
            {book.textStatus === "pending" && <span className="shrink-0">· processing</span>}
          </span>
        </span>
        <span className="flex items-center gap-1">
          <RoundBtn label="Previous page" onClick={() => go(-1)} disabled={page <= 1}>
            ‹
          </RoundBtn>
          <span className="px-1.5 font-mono text-[13px] tabular-nums" aria-live="polite">
            <PageInput key={page} page={page} max={numPages} onGo={setPage} /> / {numPages || "…"}
          </span>
          <RoundBtn label="Next page" onClick={() => go(1)} disabled={!!numPages && page >= numPages}>
            ›
          </RoundBtn>
          <RoundBtn label="Zoom out" onClick={() => setZoomIdx((z) => Math.max(0, z - 1))} disabled={zoomIdx === 0}>
            −
          </RoundBtn>
          <RoundBtn label="Zoom in" onClick={() => setZoomIdx((z) => Math.min(ZOOMS.length - 1, z + 1))} disabled={zoomIdx === ZOOMS.length - 1}>
            +
          </RoundBtn>
          <RoundBtn label={pinned ? "Unpin" : "Pin"} title={pinned ? "Pinned" : "Pin this book"} onClick={pin} pressed={pinned}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill={pinned ? "#EDEBE6" : "none"} stroke="#EDEBE6" strokeWidth="1.5" aria-hidden="true">
              <path d="M8 3h8l-1 6 3 4H6l3-4z" />
              <path d="M12 13v8" />
            </svg>
          </RoundBtn>
          {onOpenSettings && (
            <RoundBtn label="Book settings" onClick={onOpenSettings}>
              <span aria-hidden="true">⋯</span>
            </RoundBtn>
          )}
        </span>
      </div>

      <div ref={wrap} className="bg-ground relative overflow-auto rounded-[18px] px-3 py-6 sm:px-6 sm:py-8">
        {error ? (
          <div className="text-muted py-16 text-center text-sm">{error}</div>
        ) : (
          <div ref={pageBox} className={cn(styles.page, !doc && "min-h-[420px] opacity-60")}>
            <canvas ref={canvasRef} aria-label={`Page ${page}`} />
            <div ref={textRef} className="textLayer" />
          </div>
        )}
        {!doc && !error && <div className="text-muted absolute inset-0 grid place-items-center font-mono text-xs">Loading…</div>}
        {sel && (
          <button
            onMouseDown={(e) => e.preventDefault()}
            onClick={saveHighlight}
            className="bg-text text-ground absolute z-10 -translate-x-1/2 -translate-y-[calc(100%+8px)] cursor-pointer rounded-full px-3 py-1.5 font-mono text-[11px] tracking-[0.08em] uppercase shadow-lg"
            style={{ left: sel.x, top: sel.y }}
          >
            Save highlight
          </button>
        )}
        {note && (
          <div role="status" className="bg-inner text-text absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full px-3 py-1.5 font-mono text-[11px]">
            {note}
          </div>
        )}
      </div>
    </section>
  );
}

function RoundBtn({
  label,
  title,
  onClick,
  disabled,
  pressed,
  children,
}: {
  label: string;
  title?: string;
  onClick: () => void;
  disabled?: boolean;
  pressed?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      aria-label={label}
      title={title ?? label}
      aria-pressed={pressed}
      onClick={onClick}
      disabled={disabled}
      className="text-text hover:bg-chip grid h-8 w-8 cursor-pointer place-items-center rounded-full font-mono text-sm transition-colors duration-150 disabled:cursor-default disabled:opacity-35 disabled:hover:bg-transparent"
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
      className="hover:bg-chip focus:bg-chip w-[4ch] rounded-md bg-transparent text-right outline-none"
      style={{ width: `${Math.max(2, String(max || page).length) + 1}ch` }}
    />
  );
}
