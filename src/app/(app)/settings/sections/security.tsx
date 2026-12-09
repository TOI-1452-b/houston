// Owned by "Auth & Setup". Settings › Security: password, two-factor, passkeys, active sessions.
import { desc, eq } from "drizzle-orm";
import { Card, CardHeader, EmptyState, PillLink } from "@/components/ui/primitives";
import { SecurityPanel } from "@/components/settings/SecurityPanel";
import { db } from "@/db";
import { passkey, session as sessionTable } from "@/db/schema";
import { describeUserAgent } from "@/lib/user-agent";
import { getSession } from "@/server/auth/session";

export async function SecuritySection() {
  const current = await getSession();
  if (!current) {
    return (
      <Card>
        <CardHeader title="Security" titleClassName="text-text" />
        <EmptyState
          text="Sign in to change your password, set up two-factor and passkeys, and see where you are signed in."
          action={
            <PillLink href="/login?next=%2Fsettings%23security" size="sm">
              Sign in
            </PillLink>
          }
        />
      </Card>
    );
  }
  const [sessions, keys] = await Promise.all([
    db
      .select()
      .from(sessionTable)
      .where(eq(sessionTable.userId, current.user.id))
      .orderBy(desc(sessionTable.updatedAt)),
    db
      .select({ id: passkey.id, name: passkey.name, createdAt: passkey.createdAt, deviceType: passkey.deviceType })
      .from(passkey)
      .where(eq(passkey.userId, current.user.id)),
  ]);
  return (
    <Card className="gap-4">
      <CardHeader title="Security" titleClassName="text-text" className="pb-0" />
      <SecurityPanel
        twoFactorEnabled={!!(current.user as { twoFactorEnabled?: boolean | null }).twoFactorEnabled}
        passkeys={keys.map((k) => ({
          id: k.id,
          name: k.name ?? "Passkey",
          createdAt: k.createdAt?.toISOString() ?? null,
        }))}
        sessions={sessions
          .filter((s) => s.expiresAt > new Date())
          .map((s) => ({
            id: s.id,
            device: describeUserAgent(s.userAgent),
            ip: formatIp(s.ipAddress),
            lastSeen: s.updatedAt.toISOString(),
            current: s.id === current.session.id,
          }))}
      />
    </Card>
  );
}

/** Loopback and unspecified addresses read as "localhost"; long IPv6 forms are shortened. */
function formatIp(ip: string | null): string | null {
  if (!ip) return null;
  if (/^(::1?|127\.0\.0\.1|::ffff:127\.0\.0\.1|(0{1,4}:){7}0{0,3}[01])$/.test(ip)) return "localhost";
  return ip.replace(/\b0{1,3}([0-9a-f])/gi, "$1");
}
