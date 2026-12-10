// Always-on tools (VITA-103/112): overview, modules, non-secret settings, env status.
import { z } from "zod";
import { getActiveModules } from "@/server/dashboard";
import { MODULES } from "@/lib/modules";
import { getOverview } from "@/server/assistant/overview";
import { DATE_FORMATS, getProfile, LANGUAGES, listEnv, secretStatuses, updateProfile, WEEK_STARTS } from "@/server/assistant/profile";
import type { ToolDef } from "../types";
import { dashboardTools } from "./analytics";
import { settingsHref } from "@/lib/settings-sections";

/** Keeps per-tool input inference while collecting into ToolDef[]. */
const tool = <S extends z.ZodRawShape>(t: ToolDef<S>) => t as unknown as ToolDef;

export const coreTools: ToolDef[] = [
  tool({
    name: "get_overview",
    description:
      "Whole dashboard overview in one call: greeting, what needs the owner, key numbers per active section, last 7 days. Start here.",
    input: {},
    readOnly: true,
    handler: async () => ({ data: await getOverview(), link: "/" }),
  }),
  tool({
    name: "list_modules",
    description: "List dashboard modules and whether each is active (its widget is on the dashboard).",
    input: {},
    readOnly: true,
    handler: async () => {
      const active = await getActiveModules();
      return {
        data: MODULES.map((m) => ({ id: m.id, label: m.label, active: active.has(m.id), page: m.href })),
      };
    },
  }),
  tool({
    name: "get_settings",
    description: "Profile and preferences (name, digest email, time zone, language, date format, week start). Keys only as set / not set.",
    input: {},
    readOnly: true,
    handler: async () => ({
      data: { profile: await getProfile(), keys: await secretStatuses() },
      link: settingsHref("profile"),
    }),
  }),
  tool({
    name: "update_settings",
    description:
      "Change profile settings: name, email (for digests), timeZone (IANA, e.g. Europe/Berlin), language (en|de), dateFormat, weekStart (monday|sunday). Keys and passwords can't be changed here.",
    input: {
      name: z.string().min(1).max(80).optional(),
      email: z.string().max(200).optional().describe("Email for digests; '' clears it."),
      timeZone: z.string().optional(),
      language: z.enum(LANGUAGES).optional(),
      dateFormat: z.enum(DATE_FORMATS).optional(),
      weekStart: z.enum(WEEK_STARTS).optional(),
    },
    handler: async (a) => {
      const res = await updateProfile(
        { name: a.name, email: a.email, timezone: a.timeZone, language: a.language, dateFormat: a.dateFormat, weekStart: a.weekStart },
        "claude_mcp",
      );
      if (res.error) return { error: res.error };
      return { data: { changed: res.changed, profile: await getProfile() }, link: settingsHref("profile") };
    },
  }),
  tool({
    name: "list_env",
    description: "Names of the app's environment variables and whether each is set. Never values.",
    input: {},
    readOnly: true,
    handler: async () => ({ data: listEnv() }),
  }),
  // Dashboard layout tools (VITA-132), always on. Defined in ./analytics.ts.
  ...dashboardTools,
];
