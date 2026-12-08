/** IANA time zones (server side, so server and client render the same list). */
export function timeZones(current?: string | null): string[] {
  let all: string[];
  try {
    all = Intl.supportedValuesOf("timeZone");
  } catch {
    all = ["Europe/Berlin", "Europe/London", "America/New_York", "UTC"];
  }
  if (!all.includes("UTC")) all = [...all, "UTC"];
  return current && !all.includes(current) ? [current, ...all] : all;
}
