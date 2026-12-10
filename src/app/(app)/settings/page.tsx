// Settings are a modal now (SettingsSlot, `?settings=<section>.<row>` on any page). /settings only
// redirects: back to the page the link was clicked on (same-origin Referer) or to the overview,
// with the modal open. Old anchors (/settings#notifications) survive the redirect as a hash, which
// the modal maps to a section; `?section=` works too.
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { settingsHref } from "@/lib/settings-sections";

export default async function SettingsRedirect({ searchParams }: { searchParams: Promise<{ section?: string }> }) {
  const [{ section }, h] = await Promise.all([searchParams, headers()]);
  redirect(settingsHref(section ?? "", await backTo(h)));
}

async function backTo(h: Headers): Promise<string> {
  const ref = h.get("referer");
  const host = h.get("x-forwarded-host") ?? h.get("host");
  if (!ref || !host) return "/";
  try {
    const u = new URL(ref);
    if (u.host !== host || /^\/(settings|login|setup|api|assistant|mail\/settings)(\/|$)/.test(u.pathname)) return "/";
    u.searchParams.delete("settings");
    const qs = u.searchParams.toString();
    return `${u.pathname}${qs ? `?${qs}` : ""}`;
  } catch {
    return "/";
  }
}
