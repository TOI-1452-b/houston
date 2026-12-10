// Mail settings moved into the settings modal (Settings › Mail). Old links and OAuth round trips
// that still point here land on the inbox with the modal open; `#mailboxes` and the other old
// anchors survive the redirect as a hash, which the modal maps to the row.
import { redirect } from "next/navigation";
import { settingsHref } from "@/lib/settings-sections";

export default async function MailSettingsRedirect({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const q = new URLSearchParams();
  for (const k of ["error", "connectError", "connected", "connection"]) {
    const v = sp[k];
    if (typeof v === "string") q.set(k, v);
  }
  const qs = q.toString();
  redirect(settingsHref("mail", `/mail${qs ? `?${qs}` : ""}`));
}
