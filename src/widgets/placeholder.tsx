import Link from "next/link";
import type { WidgetProps } from "./types";
import { EmptyState } from "@/components/ui/primitives";

/** Temporary tile until a module ships its real widget. */
export function PlaceholderTile({ title, href }: { title: string; href: string | null } & WidgetProps) {
  const body = (
    <>
      <span className="tile-title">{title}</span>
      <EmptyState text="Coming soon." />
    </>
  );
  const cls =
    "bg-card border-border text-text rounded-card flex h-full min-w-0 flex-col gap-4 border p-5 transition-[background-color,border-color] duration-150 ease-out hover:bg-card-hover hover:border-border-strong";
  return href ? (
    <Link href={href} data-card="" className={cls}>
      {body}
    </Link>
  ) : (
    <section data-card="" className={cls}>{body}</section>
  );
}
