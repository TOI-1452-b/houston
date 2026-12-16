"use client";
import { useEffect, useRef, useState } from "react";

/**
 * Wraps sanitized HTML for an `<iframe sandbox srcdoc>`. The CSP blocks all remote
 * loads (images, fonts, CSS) unless `loadImages` is set; scripts never run (sandbox
 * without allow-scripts). allow-same-origin only lets the parent measure the height.
 */
export function mailHtmlDocument(html: string, loadImages: boolean): string {
  const img = loadImages ? "img-src data: https: http:;" : "img-src data:;";
  // Blocked remote images would keep their full width/height as an empty box until "Load images" (MAIL-25).
  const hideBlocked = loadImages ? "" : 'img:not([src^="data:"]){display:none!important}';
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; ${img} style-src 'unsafe-inline'; font-src data:;"><base target="_blank"><style>html,body{margin:0;padding:0;background:#fff;color:#111;font:14px/1.5 -apple-system,Inter,system-ui,sans-serif;overflow-wrap:anywhere}body{padding:16px}img{max-width:100%;height:auto}table{max-width:100%}${hideBlocked}</style></head><body>${html}</body></html>`;
}

/** Sanitized mail HTML in a sandboxed, auto-height iframe. */
export function MailHtml({ html, loadImages, title }: { html: string; loadImages: boolean; title: string }) {
  const ref = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(120);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let ro: ResizeObserver | null = null;
    const measure = () => {
      const doc = el.contentDocument;
      if (!doc?.body) return;
      setHeight(Math.min(4000, Math.max(60, doc.documentElement.scrollHeight)));
      ro?.disconnect();
      ro = new ResizeObserver(() => setHeight(Math.min(4000, Math.max(60, doc.documentElement.scrollHeight))));
      ro.observe(doc.body);
    };
    el.addEventListener("load", measure);
    measure();
    return () => {
      el.removeEventListener("load", measure);
      ro?.disconnect();
    };
  }, [html, loadImages]);

  return (
    <iframe
      ref={ref}
      title={title}
      sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
      srcDoc={mailHtmlDocument(html, loadImages)}
      className="rounded-inner border-border w-full border bg-white"
      style={{ height }}
    />
  );
}
