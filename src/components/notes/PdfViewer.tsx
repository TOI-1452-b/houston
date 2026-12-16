"use client";
// In-app PDF reader for note attachments (VITA-133: "PDF opens in the reader").
// pdf.js renders one page at a time; arrows / PageUp / PageDown turn pages, Esc closes.
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist";
import { ChevronLeft, ChevronRight, Download, Minus, Plus, X } from "lucide-react";

const ZOOMS = [0.6, 0.75, 0.9, 1, 1.15, 1.3, 1.5, 1.75, 2];

let pdfjsPromise: Promise<typeof import("pdfjs-dist")> | null = null;
function loadPdfjs() {
  pdfjsPromise ??= import("pdfjs-dist").then((m) => {
    m.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
    return m;
  });
  return pdfjsPromise;
}

export function PdfViewer({ url, name, onClose }: { url: string; name: string; onClose: () => void }) {
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [page, setPage] = useState(1);
  const [zoomIdx, setZoomIdx] = useState(3);
  const [error, setError] = useState<string | null>(null);
  const [width, setWidth] = useState(0);
  const wrap = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    let cancelled = false;
    let loaded: PDFDocumentProxy | null = null;
    loadPdfjs()
      .then((pdfjs) => pdfjs.getDocument({ url }).promise)
      .then((d) => {
        loaded = d;
        if (cancelled) return void d.loadingTask.destroy();
        setDoc(d);
      })
      .catch((e) => !cancelled && setError(e instanceof Error ? e.message : "Could not open the PDF."));
    return () => {
      cancelled = true;
      void loaded?.loadingTask.destroy();
    };
  }, [url]);

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth - 32));
    ro.observe(el);
    setWidth(el.clientWidth - 32);
    closeRef.current?.focus();
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (!doc || width <= 0) return;
    let task: RenderTask | null = null;
    let cancelled = false;
    (async () => {
      const p = await doc.getPage(page);
      if (cancelled) return;
      const base = p.getViewport({ scale: 1 });
      const scale = Math.min(width / base.width, 1.6) * ZOOMS[zoomIdx];
      const vp = p.getViewport({ scale });
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const canvas = canvasRef.current!;
      canvas.width = Math.floor(vp.width * dpr);
      canvas.height = Math.floor(vp.height * dpr);
      canvas.style.width = `${Math.floor(vp.width)}px`;
      canvas.style.height = `${Math.floor(vp.height)}px`;
      task = p.render({ canvas, viewport: vp, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined });
      await task.promise;
    })().catch((e) => {
      if (!cancelled && (e as { name?: string })?.name !== "RenderingCancelledException") setError(String((e as Error)?.message ?? e));
    });
    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [doc, page, width, zoomIdx]);

  const pages = doc?.numPages ?? 0;
  const go = useCallback((d: number) => setPage((p) => Math.min(Math.max(1, p + d), pages || 1)), [pages]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      } else if (e.key === "ArrowRight" || e.key === "PageDown") {
        e.preventDefault();
        go(1);
      } else if (e.key === "ArrowLeft" || e.key === "PageUp") {
        e.preventDefault();
        go(-1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [go, onClose]);

  const sep = url.includes("?") ? "&" : "?";
  // Portalled to <body>: the frosted editor panel (backdrop-filter) would otherwise be the containing block of this
  // fixed overlay and clip it to the panel.
  return createPortal(
    <div className="note-noprint fixed inset-0 z-50 flex flex-col bg-scrim p-[clamp(8px,3vw,32px)]" role="dialog" aria-modal="true" aria-label={`PDF: ${name}`} onClick={onClose}>
      <div data-glass="" className="border-border-strong rounded-card shadow-overlay mx-auto bg-(--color-card) flex min-h-0 w-full max-w-[980px] flex-1 flex-col overflow-hidden border" onClick={(e) => e.stopPropagation()}>
        <div className="border-border flex shrink-0 items-center gap-1 border-b px-3 py-2">
          <span className="min-w-0 flex-1 truncate px-2 text-[14px] font-medium">{name}</span>
          <button type="button" className="tb" aria-label="Previous page" disabled={page <= 1} onClick={() => go(-1)}>
            <ChevronLeft size={15} />
          </button>
          <span className="text-muted num font-mono text-[12px]">
            {page} / {pages || "…"}
          </span>
          <button type="button" className="tb" aria-label="Next page" disabled={!pages || page >= pages} onClick={() => go(1)}>
            <ChevronRight size={15} />
          </button>
          <button type="button" className="tb" aria-label="Zoom out" disabled={zoomIdx === 0} onClick={() => setZoomIdx((z) => Math.max(0, z - 1))}>
            <Minus size={15} />
          </button>
          <button type="button" className="tb" aria-label="Zoom in" disabled={zoomIdx === ZOOMS.length - 1} onClick={() => setZoomIdx((z) => Math.min(ZOOMS.length - 1, z + 1))}>
            <Plus size={15} />
          </button>
          <a className="tb" aria-label="Download" href={`${url}${sep}download=1`}>
            <Download size={15} />
          </a>
          <button ref={closeRef} type="button" className="tb" aria-label="Close" onClick={onClose}>
            <X size={15} />
          </button>
        </div>
        <div ref={wrap} className="flex min-h-0 flex-1 justify-center overflow-auto overscroll-contain p-4" style={{ scrollbarWidth: "thin" }}>
          {error ? (
            <p className="text-muted self-center text-[13px]">{error}</p>
          ) : (
            <canvas ref={canvasRef} className="h-fit rounded-sm bg-white" aria-label={`Page ${page}`} />
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
