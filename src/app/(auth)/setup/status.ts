// Server-only status for the setup page (not a server action).
import "server-only";
import { headers } from "next/headers";
import { getSetting } from "@/lib/settings";
import { getSmtpPublic } from "@/server/auth/mail";
import { anthropicStatus } from "@/server/auth/keys";
import { getViewer } from "@/server/auth/session";
import { getOwner, getSetupWindow } from "@/server/auth/state";
import { timeZones } from "@/lib/timezones";

export type SetupStatus = Awaited<ReturnType<typeof loadStatus>>;

export async function loadStatus() {
  const [{ viewer }, owner, smtp, ai, basicsDone, aiDone, window, sentAt] = await Promise.all([
    getViewer(await headers()),
    getOwner(),
    getSmtpPublic(),
    anthropicStatus(),
    getSetting<boolean>("setup.basicsDone", false),
    getSetting<boolean>("setup.aiDone", false),
    getSetupWindow(),
    getSetting<string | null>("setup.verificationSentAt", null),
  ]);
  const [timezone, language, dateFormat] = await Promise.all([
    getSetting<string | null>("profile.timezone", null),
    getSetting<string>("profile.language", "en"),
    getSetting<string>("profile.dateFormat", "dd.MM.yyyy"),
  ]);
  const step = !owner ? 1 : !smtp?.verifiedAt ? 2 : !owner.emailVerified ? 3 : !basicsDone ? 4 : !aiDone ? 5 : 6;
  return {
    step: step as 1 | 2 | 3 | 4 | 5 | 6,
    viewer,
    owner: owner ? { name: owner.name, email: owner.email, verified: owner.emailVerified } : null,
    smtp,
    ai,
    basics: { timezone, language, dateFormat },
    zones: timeZones(timezone),
    windowEnd: window?.end.toISOString() ?? null,
    verificationSentAt: sentAt,
  };
}

