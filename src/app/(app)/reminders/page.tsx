// Owned by milestone "11 · Reminders" (VITA-117, 136, 137, 138). Design: docs/design/project/Reminders.dc.html.
import { RemindersScreen } from "@/components/reminders/RemindersScreen";
import { requireModule } from "@/server/guards";

export default async function RemindersPage({ searchParams }: { searchParams: Promise<{ f?: string; id?: string; new?: string }> }) {
  await requireModule("reminders");
  const sp = await searchParams;
  return <RemindersScreen filter={sp.f} selectedId={sp.id ? Number(sp.id) : undefined} isNew={sp.new === "1"} />;
}
