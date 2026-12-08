import Link from "next/link";

export type Crumb = { label: string; href?: string };

/**
 * Breadcrumb `Overview / Section / Item` (VITA-91/92/140). Not a heading: the page name is the
 * page's `<h1>`. Every part except the last is a link up. `mark` is rendered first and links to
 * the overview; on phones only the mark shows so the header stays one row.
 */
export function Breadcrumb({ crumbs, mark }: { crumbs: Crumb[]; mark?: React.ReactNode }) {
  return (
    <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-3 text-[13px]">
      {mark && (
        <Link href="/" aria-label="Overview" className="shrink-0 rounded-[10px]">
          {mark}
        </Link>
      )}
      <ol className="m-0 hidden min-w-0 list-none items-center gap-2 p-0 md:flex">
        <li className="shrink-0">
          <Link href="/" className="text-muted hover:text-text no-underline hover:underline">
            Overview
          </Link>
        </li>
        {crumbs.map((c, i) => (
          <li key={i} className="flex min-w-0 items-center gap-2">
            <span className="text-faint" aria-hidden>
              /
            </span>
            {c.href && i < crumbs.length - 1 ? (
              <Link
                href={c.href}
                className="text-muted hover:text-text truncate no-underline hover:underline"
                title={c.label}
              >
                {c.label}
              </Link>
            ) : (
              <span className="text-text-soft truncate" aria-current="page" title={c.label}>
                {c.label}
              </span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}
