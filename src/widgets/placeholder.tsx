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
    "bg-card border-border text-text flex h-full min-w-0 flex-col gap-5 rounded-[24px] border p-7 transition-[background,border-color,transform] duration-200 hover:-translate-y-0.5 hover:bg-card-hover hover:border-border-strong";
  return href ? (
    <Link href={href} className={cls}>
      {body}
    </Link>
  ) : (
    <section className={cls}>{body}</section>
  );
}
