// Book cover: page 1 image, or the generated cover (ground color, one accent shape, title and author).
// No gradients (VITA-102). The cover is an object with its own (always dark) ground from the data, so its ink is
// fixed light in both modes. Mission: no shadow, a 1px edge instead.
import type { CoverSpec } from "@/db/schema/reading";
import { autoCoverSpec } from "@/server/reading/cover-spec";

export type CoverBook = {
  title: string;
  author: string | null;
  coverSource: string | null;
  coverSpec: CoverSpec | null;
  coverUrl: string | null;
};

export function BookCover({ book, width = 60, className }: { book: CoverBook; width?: number; className?: string }) {
  const height = Math.round(width * 1.5);
  const style = { width, height };
  if (book.coverSource === "page1" && book.coverUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- private, auth-protected image route
      <img src={book.coverUrl} alt={`Cover of ${book.title}`} width={width} height={height} className={`border-border rounded-chip shrink-0 border object-cover ${className ?? ""}`} style={style} />
    );
  }
  const spec = book.coverSpec ?? autoCoverSpec(book.title, book.author);
  const k = width / 60;
  const s = 26 * k;
  const shape = (() => {
    const base = { alignSelf: "flex-end" as const, flexShrink: 0 };
    switch (spec.shape) {
      case "circle":
        return <span style={{ ...base, width: s, height: s, borderRadius: s, background: spec.accent }} />;
      case "bar":
        return <span style={{ ...base, alignSelf: "stretch", height: 4 * k, borderRadius: 2 * k, background: spec.accent }} />;
      case "square":
        return <span style={{ ...base, width: s * 0.8, height: s * 0.8, borderRadius: 3 * k, background: spec.accent }} />;
      case "arc":
        return (
          <span
            style={{ ...base, width: s, height: s / 2, borderTopLeftRadius: s, borderTopRightRadius: s, border: `${1.5 * k}px solid ${spec.accent}`, borderBottom: 0 }}
          />
        );
      case "dot":
        return <span style={{ ...base, width: 8 * k, height: 8 * k, borderRadius: 8 * k, background: spec.accent }} />;
      default:
        return <span style={{ ...base, width: s, height: s, borderRadius: s, border: `${1.5 * k}px solid ${spec.accent}` }} />;
    }
  })();
  // Thumbnails are too small for legible text: show only the shape (the title sits next to them).
  const tiny = width < 48;
  return (
    <div
      role="img"
      aria-label={`Cover of ${book.title}`}
      className={`border-border rounded-chip flex shrink-0 flex-col justify-between overflow-hidden border ${className ?? ""}`}
      style={{ ...style, background: spec.bg, padding: `${8 * k}px ${7 * k}px` }}
    >
      {!tiny && (
        <span className="line-clamp-4 font-display font-medium text-white/95" style={{ fontSize: 9 * k, lineHeight: 1.15 }}>
          {book.title}
        </span>
      )}
      {shape}
      {!tiny && (
        <span className="truncate text-white/70" style={{ fontSize: 6.5 * k }}>
          {book.author ?? ""}
        </span>
      )}
    </div>
  );
}

export function coverLine(book: { coverSource: string | null; coverSpec: CoverSpec | null }, short = false) {
  if (book.coverSource === "page1") return short ? "From page 1" : "Cover from page 1";
  if (book.coverSpec?.by === "claude") return short ? "Made by Claude" : "Cover made by Claude";
  return short ? "Generated" : "Generated cover";
}
