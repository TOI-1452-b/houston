import { desc } from "drizzle-orm";
import { db } from "@/db";
import { mcpCalls } from "@/db/schema";
import { Chip } from "@/components/ui/primitives";
import { OpenPaletteButton } from "./OpenPaletteButton";
import { VoiceButton } from "./VoiceButton";
import { GearLink } from "./GearLink";
import { getSetting } from "@/lib/settings";
import { Breadcrumb, type Crumb } from "@/components/ui/breadcrumb";
import { ContentScrollRestorer } from "@/components/ui/layout";

export type { Crumb };

/** Initials for the header mark from Settings › Profile name (no personal default in the repo). */
export function initialsOf(name: string | null | undefined): string {
  const parts = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "CC";
  const first = parts[0][0] ?? "";
  const last = parts.length > 1 ? (parts[parts.length - 1][0] ?? "") : (parts[0][1] ?? "");
  return (first + last).toUpperCase();
}

async function markInitials() {
  try {
    return initialsOf(await getSetting<string>("profile.name", ""));
  } catch {
    return "CC";
  }
}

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
  const [connected, initials] = await Promise.all([mcpConnected(), markInitials()]);
  return (
    <div className="bg-ground text-text flex h-dvh flex-col overflow-hidden">
      <header className="relative z-20 flex shrink-0 flex-wrap items-center justify-between gap-x-8 gap-y-4 border-b border-[#1C1C1B] px-[clamp(20px,5vw,64px)] py-5">
        {overview ? (
          <div className="flex items-center gap-3">
            <Mark initials={initials} />
            <span className="text-[15px] font-medium">Command Center</span>
          </div>
        ) : (
          <Breadcrumb crumbs={crumbs} mark={<Mark initials={initials} />} />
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
      <ContentScrollRestorer />
    </div>
  );
}

/** Alias: the component library name from VITA-91/118. */
export const AppShell = Shell;

function Mark({ initials }: { initials: string }) {
  return (
    <span className="bg-text text-ground grid h-8 w-8 place-items-center rounded-[10px] font-mono text-[11px] font-medium">
      {initials}
    </span>
  );
}
