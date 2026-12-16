import { desc } from "drizzle-orm";
import { db } from "@/db";
import { mcpCalls } from "@/db/schema";
import { OpenPaletteButton } from "./OpenPaletteButton";
import { VoiceButton } from "./VoiceButton";
import { GearLink } from "./GearLink";
import { Ambient } from "./Ambient";
import { getSetting } from "@/lib/settings";
import { Breadcrumb, type Crumb } from "@/components/ui/breadcrumb";
import { ContentScrollRestorer } from "@/components/ui/layout";
import { DatePrefsProvider } from "@/components/ui/date";
import { getDatePrefs } from "@/lib/date-prefs";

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
 * App shell (VITA-92/118/140): one screen tall, fixed one-row header, only #content scrolls.
 * Header at every width: logo (+ breadcrumb from md), global search, mic, gear. Page actions do NOT
 * go here: put them into the page's own title row (`<PageTitle actions={…} />` from ui/layout).
 * `crumbs` empty = overview header (brand name instead of breadcrumb, MCP status chip).
 */
export async function Shell({ crumbs = [], children }: { crumbs?: Crumb[]; children: React.ReactNode }) {
  const overview = crumbs.length === 0;
  const [connected, initials, datePrefs] = await Promise.all([mcpConnected(), markInitials(), getDatePrefs()]);
  return (
    <div className="bg-ground text-text relative isolate flex h-dvh flex-col overflow-hidden">
      <Ambient />
      <a
        href="#content"
        className="bg-accent text-accent-ink rounded-inner sr-only z-30 px-4 py-2 text-[13px] font-medium no-underline focus:not-sr-only focus:absolute focus:top-4 focus:left-4"
      >
        Skip to content
      </a>
      <header className="px-edge bg-card border-line relative z-20 flex h-16 shrink-0 flex-nowrap items-center gap-3 border-b md:gap-6">
        <div className="flex min-w-0 shrink items-center gap-3">
          {overview ? (
            <>
              <Mark initials={initials} />
              <span className="hidden truncate text-[15px] font-medium tracking-[-0.01em] sm:inline">Command Center</span>
            </>
          ) : (
            <Breadcrumb crumbs={crumbs} mark={<Mark initials={initials} />} />
          )}
        </div>

        <div className="ml-auto flex min-w-0 items-center gap-2 md:flex-[0_1_470px]">
          <OpenPaletteButton />
          <VoiceButton />
        </div>

        <div className="flex shrink-0 items-center gap-3">
          {overview && (
            <span className="hidden xl:contents">
              <span className="text-muted flex items-center gap-2 text-[12px]">
                <span className={connected ? "text-blue" : "text-faint"}>MCP</span>{" "}
                <span className="text-text-soft">{connected ? "connected" : "idle"}</span>
              </span>
            </span>
          )}
          <GearLink />
        </div>
      </header>
      {/* Overlays lock scroll with an inline overflow style on #content (ui/scroll-lock); a dialog
          that opens on load (`?new=1`) can do that before this node hydrates (QA SHELL-9). */}
      <div id="content" tabIndex={-1} suppressHydrationWarning className="relative z-10 min-h-0 flex-1 overflow-y-auto outline-none">
        <DatePrefsProvider prefs={datePrefs}>{children}</DatePrefsProvider>
      </div>
      <ContentScrollRestorer />
    </div>
  );
}

/** Alias: the component library name from VITA-91/118. */
export const AppShell = Shell;

function Mark({ initials }: { initials: string }) {
  return (
    <span data-logo className="bg-text text-ground rounded-inner grid h-8 w-8 shrink-0 place-items-center text-[12px] font-medium tracking-[-0.01em]">
      {initials}
    </span>
  );
}
