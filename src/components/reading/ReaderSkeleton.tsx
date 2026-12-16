// Placeholder page while pdf.js and the first page load (VITA-148): a page-shaped block with
// a few text lines, plus the status text. Used inside the reader and as the dynamic-import fallback.
import styles from "./reader.module.css";

export function PageSkeleton({ text }: { text: string }) {
  return (
    <div role="status" aria-live="polite" className="mx-auto flex w-full max-w-[560px] flex-col items-center gap-4">
      <div
        className="bg-inner flex aspect-[1/1.414] w-full motion-safe:animate-pulse flex-col gap-3 rounded-sm p-[8%]"
        aria-hidden="true"
      >
        <span className="bg-chip rounded-chip h-4 w-1/2" />
        <span className="bg-chip rounded-chip mt-3 h-2.5 w-full" />
        <span className="bg-chip rounded-chip h-2.5 w-[94%]" />
        <span className="bg-chip rounded-chip h-2.5 w-[97%]" />
        <span className="bg-chip rounded-chip h-2.5 w-[60%]" />
        <span className="bg-chip rounded-chip mt-3 h-2.5 w-full" />
        <span className="bg-chip rounded-chip h-2.5 w-[91%]" />
        <span className="bg-chip rounded-chip h-2.5 w-[75%]" />
      </div>
      <span className="text-muted text-[13px]">{text}</span>
    </div>
  );
}

export function ReaderSkeleton() {
  return (
    <section
      aria-label="PDF viewer"
      aria-busy="true"
      className="bg-card border-border rounded-card flex min-w-0 flex-[3_1_540px] flex-col gap-4 border px-4 py-4 sm:px-5"
    >
      <span className="bg-inner rounded-inner h-5 w-48 max-w-full motion-safe:animate-pulse" aria-hidden="true" />
      <div className={`${styles.sheet} border-line rounded-inner border px-3 py-6 sm:px-6 sm:py-8`}>
        <PageSkeleton text="Loading reader…" />
      </div>
    </section>
  );
}
