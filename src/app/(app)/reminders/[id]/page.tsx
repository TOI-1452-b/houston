// Deep link /reminders/{id} (MCP responses, notifications, ⌘K).
import { notFound } from "next/navigation";
import { RemindersScreen } from "@/components/reminders/RemindersScreen";
import { requireModule } from "@/server/guards";

export default async function ReminderPage({ params }: { params: Promise<{ id: string }> }) {
  await requireModule("reminders");
  const { id } = await params;
  const n = Number(id);
  if (!Number.isInteger(n) || n < 1) notFound();
  return <RemindersScreen selectedId={n} />;
}
