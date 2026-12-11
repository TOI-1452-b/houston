// Unmatched URLs (QA SHELL-10). Rendered without the (app) layout, so it mounts ⌘K itself;
// notFound() inside (app) pages uses (app)/not-found.tsx, whose layout already has the palette.
import { CommandPalette } from "@/components/shell/CommandPalette";
import { NotFoundPage } from "@/components/shell/NotFoundPage";
import { MODULES } from "@/lib/modules";
import { getActiveModules } from "@/server/dashboard";
import { getDatePrefs } from "@/lib/date-prefs";

export const metadata = { title: "Not found · Command Center" };

export default async function NotFound() {
  const [active, datePrefs] = await Promise.all([getActiveModules().catch(() => new Set<string>()), getDatePrefs()]);
  const pages = MODULES.filter((m) => m.href && active.has(m.id)).map((m) => ({
    label: m.label,
    href: m.href!,
    module: m.id,
    keywords: m.keywords,
  }));
  return (
    <>
      <NotFoundPage />
      <CommandPalette pages={pages} datePrefs={datePrefs} />
    </>
  );
}
