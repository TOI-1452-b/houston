// Quick-add fallback (VITA-136): only when the local parser finds no time and an
// Anthropic key is set. Returns the same shape as the local parser.
import Anthropic from "@anthropic-ai/sdk";
import { getSetting } from "@/lib/settings";
import { parseReminderText, type ParsedReminder } from "./lib/parse";
import { isValidRRule } from "./lib/rrule";
import { ruleChip } from "./lib/repeat";
import { fmtDateInput, fmtTime, zonedToUtc } from "./lib/time";

export async function parseWithFallback(text: string, tz: string, now = new Date()): Promise<(ParsedReminder & { source: "local" | "ai" }) | null> {
  const local = parseReminderText(text, { now, tz });
  if (local) return { ...local, source: "local" };
  const key = await getSetting<string | null>("anthropic.apiKey", null).catch(() => null);
  if (!key) return null;
  try {
    const client = new Anthropic({ apiKey: key });
    const res = await client.messages.create({
      model: "claude-haiku-5-5",
      max_tokens: 300,
      messages: [
        {
          role: "user",
          content: `Today is ${fmtDateInput(now, tz)} ${fmtTime(now, tz)} in ${tz}. Turn this reminder request into JSON with keys title (short imperative), date (YYYY-MM-DD), time (HH:MM, 24h), rrule (RFC 5545 RRULE body like FREQ=WEEKLY;BYDAY=MO, or null), alerts (minutes before, array, include 0). Reply with JSON only.\n\nRequest: ${text}`,
        },
      ],
    });
    const out = res.content.map((c) => (c.type === "text" ? c.text : "")).join("");
    const json = JSON.parse(out.slice(out.indexOf("{"), out.lastIndexOf("}") + 1)) as {
      title?: string;
      date?: string;
      time?: string;
      rrule?: string | null;
      alerts?: number[];
    };
    const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(json.date ?? "");
    const t = /^(\d{1,2}):(\d{2})$/.exec(json.time ?? "09:00");
    if (!d || !t || !json.title) return null;
    const startAt = zonedToUtc(+d[1], +d[2], +d[3], +t[1], +t[2], tz);
    const rrule = json.rrule && isValidRRule(json.rrule) ? json.rrule.replace(/^RRULE:/i, "") : null;
    const alerts = [...new Set([0, ...(json.alerts ?? []).filter((n) => Number.isInteger(n) && n >= 0)])].sort((a, b) => a - b);
    return { title: json.title, startAt, rrule, alerts, chip: ruleChip(rrule, startAt, tz), source: "ai" };
  } catch (e) {
    console.warn("[reminders] AI parse failed", e instanceof Error ? e.message : e);
    return null;
  }
}
