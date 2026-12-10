import { CommandPalette } from "@/components/shell/CommandPalette";
import { SettingsController } from "@/components/settings/SettingsController";
import { MODULES } from "@/lib/modules";
import { getActiveModules } from "@/server/dashboard";
import { requireOwner } from "@/server/auth/session";
import { getDatePrefs } from "@/lib/date-prefs";

export const dynamic = "force-dynamic";

export default async function AppLayout({
  children,
  settings,
}: {
  children: React.ReactNode;
  settings: React.ReactNode;
}) {
  await requireOwner();
  const [active, datePrefs] = await Promise.all([getActiveModules(), getDatePrefs()]);
  const pages = MODULES.filter((m) => m.href && active.has(m.id)).map((m) => ({
    label: m.label,
    href: m.href!,
    module: m.id,
    keywords: m.keywords,
  }));
  return (
    <>
      {children}
      <CommandPalette pages={pages} datePrefs={datePrefs} />
      {/* Settings modal (`?settings=…` on any page) and its opener (⌘, / gear / links). */}
      {settings}
      <SettingsController />
    </>
  );
}
