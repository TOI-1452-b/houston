import { CommandPalette } from "@/components/shell/CommandPalette";
import { SettingsController } from "@/components/settings/SettingsController";
import { MODULES } from "@/lib/modules";
import { getActiveModules } from "@/server/dashboard";
import { requireOwner } from "@/server/auth/session";
import { getDatePrefs } from "@/lib/date-prefs";
import { getOverridesSafe } from "@/server/shortcuts/service";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  await requireOwner();
  const [active, datePrefs, shortcuts] = await Promise.all([getActiveModules(), getDatePrefs(), getOverridesSafe()]);
  const pages = MODULES.filter((m) => m.href && active.has(m.id)).map((m) => ({
    label: m.label,
    href: m.href!,
    module: m.id,
    keywords: m.keywords,
  }));
  return (
    <>
      {children}
      <CommandPalette pages={pages} datePrefs={datePrefs} overrides={shortcuts} />
      {/* Opener for the settings modal (⌘, / gear / links); the modal itself is the root @settings slot. */}
      <SettingsController />
    </>
  );
}
