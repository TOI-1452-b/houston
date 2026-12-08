// Owned by "Auth & Setup". Settings › Email & API keys. Secrets are write-only (masked to the last 4).
import { Card, CardHeader } from "@/components/ui/primitives";
import { EmailKeysForm } from "@/components/settings/EmailKeysForm";
import { anthropicStatus } from "@/server/auth/keys";
import { getSmtpPublic } from "@/server/auth/mail";
import { getSession } from "@/server/auth/session";

export async function EmailSection() {
  const [smtp, anthropic, session] = await Promise.all([getSmtpPublic(), anthropicStatus(), getSession()]);
  return (
    <Card className="gap-4">
      {/* Deep link alias: /settings#keys */}
      <span id="keys" className="block scroll-mt-6" aria-hidden />
      <CardHeader
        title="Email & API keys"
        titleClassName="text-text"
        className="pb-0"
        right={<span className="text-muted font-mono text-[11px]">stored encrypted</span>}
      />
      <EmailKeysForm smtp={smtp} anthropic={anthropic} testTo={session?.user.email ?? smtp?.from ?? ""} />
    </Card>
  );
}
