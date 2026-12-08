// Owned by "11 · Reminders". Settings › Notifications.
import { Card, CardHeader, EmptyState } from "@/components/ui/primitives";

export async function NotificationsSection() {
  return (
    <Card>
      <CardHeader title="Notifications" titleClassName="text-text" />
      <EmptyState text="Coming soon." />
    </Card>
  );
}
