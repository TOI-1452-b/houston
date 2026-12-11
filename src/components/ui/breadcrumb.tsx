import Link from "next/link";

export type Crumb = { label: string; href?: string };

/**
 * Breadcrumb `Overview / Section / Item` (VITA-91/92/140). Not a heading: the page name is the
 * page's `<h1>`. Every part except the last is a link up. `mark` is rendered first and links to
 * the overview; on phones only the mark shows so the header stays one row.
 */
export function Breadcrumb({ crumbs, mark }: { crumbs: Crumb[]; mark?: React.ReactNode }) {
  // Phones: the trail is hidden, so a level-3 page gets one link up to its parent (QA SHELL-11);
  // a level-2 page's parent is the overview, which the mark already links to.
  const parent = [...crumbs.slice(0, -1)].reverse().find((c) => c.href);
  return (
    <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-3 text-[13px]">
      {mark && (
        <Link href="/" aria-label="Overview" className="shrink-0 rounded-[10px]">
          {mark}
        </Link>
      )}
      {parent && (
        <Link
          href={parent.href!}
          className="text-muted hover:text-text flex min-w-0 items-center gap-1 no-underline md:hidden"
          title={`Back to ${parent.label}`}
        >
          <span aria-hidden>‹</span>
          <span className="truncate">{parent.label}</span>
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
