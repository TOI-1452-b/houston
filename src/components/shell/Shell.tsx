import Link from "next/link";
import { desc } from "drizzle-orm";
import { db } from "@/db";
import { mcpCalls } from "@/db/schema";
import { Chip } from "@/components/ui/primitives";
import { OpenPaletteButton } from "./OpenPaletteButton";
import { VoiceButton } from "./VoiceButton";
import { GearLink } from "./GearLink";

export type Crumb = { label: string; href?: string };

async function mcpConnected() {
  try {
    const [last] = await db.select({ at: mcpCalls.createdAt }).from(mcpCalls).orderBy(desc(mcpCalls.createdAt)).limit(1);
    return !!last && Date.now() - last.at.getTime() < 24 * 3600 * 1000;
  } catch {
    return false;
  }
}

/**
 * App shell (VITA-92/118): one screen tall, fixed header, only the content area scrolls.
 * `crumbs` empty = overview header (brand + search + mic). Otherwise breadcrumb header.
 */
export async function Shell({
  crumbs = [],
  actions,
  children,
}: {
  crumbs?: Crumb[];
  actions?: React.ReactNode;
  children: React.ReactNode;
}) {
  const overview = crumbs.length === 0;
  const connected = await mcpConnected();
  return (
    <div className="bg-ground text-text flex h-dvh flex-col overflow-hidden">
      <header className="relative z-20 flex shrink-0 flex-wrap items-center justify-between gap-x-8 gap-y-4 border-b border-[#1C1C1B] px-[clamp(20px,5vw,64px)] py-5">
        {overview ? (
          <div className="flex items-center gap-3">
            <Mark />
            <span className="text-[15px] font-medium">Command Center</span>
          </div>
        ) : (
          <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-3">
            <Link href="/" aria-label="Overview">
              <Mark />
            </Link>
            <Link href="/" className="lbl hover:text-text no-underline">
              Overview
            </Link>
            {crumbs.map((c, i) => (
              <span key={i} className="flex min-w-0 items-center gap-3">
                <span className="lbl">/</span>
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
        )}

        {overview && (
          <div className="flex min-w-[290px] flex-[0_1_470px] items-center gap-2">
            <OpenPaletteButton />
            <VoiceButton />
          </div>
        )}

        <div className="flex items-center gap-3">
          {actions}
          {overview && (
            <Chip tone={connected ? "ok" : "neutral"} dot>
              {connected ? "MCP connected" : "MCP idle"}
            </Chip>
          )}
          {!overview && <OpenPaletteButton compact />}
          <GearLink />
        </div>
      </header>
      <div id="content" className="min-h-0 flex-1 overflow-y-auto">
        {children}
      </div>
    </div>
  );
}

function Mark() {
  return (
    <span className="bg-text text-ground grid h-8 w-8 place-items-center rounded-[10px] font-mono text-[11px] font-medium">
      LT
    </span>
  );
}
