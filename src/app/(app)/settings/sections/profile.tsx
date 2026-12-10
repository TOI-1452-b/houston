// Owned by "Auth & Setup". Settings › Profile.
import { ProfileForm } from "@/components/settings/ProfileForm";
import { getSetting } from "@/lib/settings";
import { getSession } from "@/server/auth/session";
import { timeZones } from "@/lib/timezones";

export async function ProfileSection() {
  const [session, name, timezone, language, dateFormat, weekStart] = await Promise.all([
    getSession(),
    getSetting<string>("profile.name", ""),
    getSetting<string>("profile.timezone", "Europe/Berlin"),
    getSetting<string>("profile.language", "en"),
    getSetting<string>("profile.dateFormat", "DD.MM.YYYY"),
    getSetting<string>("profile.weekStart", "monday"),
  ]);
  return (
    <ProfileForm
      initial={{ name: name || session?.user.name || "", timezone, language, dateFormat, weekStart }}
      email={session?.user.email ?? null}
      verified={!!session?.user.emailVerified}
      zones={timeZones(timezone)}
    />
  );
}
