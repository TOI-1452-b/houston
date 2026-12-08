import "server-only";
import { getSetting } from "@/lib/settings";
import { DEFAULT_DATE_PREFS, isDateFormat, type DatePrefs } from "@/lib/format-date";

/** Settings › Profile date format, time zone and language for `formatDate` (server side). */
export async function getDatePrefs(): Promise<DatePrefs> {
  try {
    const [fmt, tz, lang] = await Promise.all([
      getSetting<string>("profile.dateFormat", DEFAULT_DATE_PREFS.dateFormat),
      getSetting<string>("profile.timezone", DEFAULT_DATE_PREFS.timeZone),
      getSetting<string>("profile.language", DEFAULT_DATE_PREFS.language),
    ]);
    return {
      dateFormat: isDateFormat(fmt) ? fmt : DEFAULT_DATE_PREFS.dateFormat,
      timeZone: tz || DEFAULT_DATE_PREFS.timeZone,
      language: lang || DEFAULT_DATE_PREFS.language,
    };
  } catch {
    return DEFAULT_DATE_PREFS;
  }
}
