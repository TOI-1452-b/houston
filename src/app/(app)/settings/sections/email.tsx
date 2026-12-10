// Owned by "Auth & Setup". Settings › Email and API keys. Secrets are write-only (masked to the last 4).
import { EmailKeysForm } from "@/components/settings/EmailKeysForm";
import { SettingsNote } from "@/components/settings/rows";
import { anthropicStatus } from "@/server/auth/keys";
import { getSmtpPublic } from "@/server/auth/mail";
import { getSession } from "@/server/auth/session";

export async function EmailSection() {
  const [smtp, anthropic, session] = await Promise.all([getSmtpPublic(), anthropicStatus(), getSession()]);
  return (
    <>
      <SettingsNote>Keys are stored encrypted and never shown again.</SettingsNote>
      <EmailKeysForm smtp={smtp} anthropic={anthropic} testTo={session?.user.email ?? smtp?.from ?? ""} />
    </>
  );
}
