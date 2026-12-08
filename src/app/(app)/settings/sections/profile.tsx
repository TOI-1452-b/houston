// Owned by "Auth & Setup". Settings › Profile.
import { Card, CardHeader, EmptyState } from "@/components/ui/primitives";

export async function ProfileSection() {
  return (
    <Card>
      <CardHeader title="Profile" titleClassName="text-text" />
      <EmptyState text="Coming soon." />
    </Card>
  );
}
