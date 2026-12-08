import { CommandPalette } from "@/components/shell/CommandPalette";
import { MODULES } from "@/lib/modules";
import { getActiveModules } from "@/server/dashboard";
import { requireOwner } from "@/server/auth/session";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  await requireOwner();
  const active = await getActiveModules();
  const pages = MODULES.filter((m) => m.href && active.has(m.id)).map((m) => ({
    label: m.label,
    href: m.href!,
    module: m.id,
    keywords: m.keywords,
  }));
  return (
    <>
      {children}
      <CommandPalette pages={pages} />
    </>
  );
}
