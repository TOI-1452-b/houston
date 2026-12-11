// What a "Send test" from a row of Settings › Notifications sends. Pure (unit-tested).
import type { DigestMessage } from "./digest-core";
import type { NotifyType } from "./prefs-core";

export type Sample = { title: string; body: string; link: string };

/** For the digest, today's real nudge when there is one; otherwise an example. */
export function sampleFor(type: NotifyType, digest: DigestMessage | null): Sample {
  if (type === "digest")
    return digest
      ? { title: digest.title, body: [digest.body, "(Test: the real one comes at your digest time.)"].filter(Boolean).join("\n"), link: "/" }
      : { title: "Today: nothing on yet", body: "Test. On days with nothing on, no digest is sent.", link: "/" };
  if (type === "urgent_news") return { title: "Example urgent headline", body: "Test. Real alerts link to the item in News.", link: "/news" };
  return { title: "Example reminder", body: "Test. Real reminders have Done and Snooze.", link: "/reminders" };
}
