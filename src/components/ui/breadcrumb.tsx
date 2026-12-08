import Link from "next/link";

export type Crumb = { label: string; href?: string };

/**
 * Breadcrumb `Overview / Section / Item` (VITA-91/92). Every part except the last is a link up.
 * `mark` is rendered first and links to the overview.
 */
export function Breadcrumb({ crumbs, mark }: { crumbs: Crumb[]; mark?: React.ReactNode }) {
  return (
    <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-3">
      {mark && (
        <Link href="/" aria-label="Overview">
          {mark}
        </Link>
      )}
      <Link href="/" className="lbl hover:text-text no-underline">
        Overview
      </Link>
      {crumbs.map((c, i) => (
        <span key={i} className="flex min-w-0 items-center gap-3">
          <span className="lbl" aria-hidden>
            /
          </span>
          {c.href && i < crumbs.length - 1 ? (
            <Link href={c.href} className="lbl hover:text-text no-underline">
              {c.label}
            </Link>
          ) : (
            <span className="lbl text-text truncate" aria-current="page">
              {c.label}
            </span>
          )}
        </span>
      ))}
    </nav>
  );
}
