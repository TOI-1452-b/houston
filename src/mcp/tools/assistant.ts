// Owned by milestone "6 · Assistant & MCP" (VITA-112, VITA-139). Assistant stats, MCP log,
// tool list and voice briefing. Token rotation and API keys are UI only (guardrails).
import { z } from "zod";
import { getAssistantStats, listMcpCalls } from "@/server/assistant/stats";
import {
  BRIEFING_CATEGORIES,
  BRIEFING_MODELS,
  briefingText,
  BriefingError,
  categoryStates,
  ENGINES,
  OPENAI_VOICES,
  getBriefingSettings,
  updateBriefingSettings,
} from "@/server/assistant/briefing";
import type { ToolDef } from "../types";
import { settingsHref } from "@/lib/settings-sections";

/** Keeps per-tool input inference while collecting into ToolDef[]. */
const tool = <S extends z.ZodRawShape>(t: ToolDef<S>) => t as unknown as ToolDef;

export const assistantTools: ToolDef[] = [
  tool({
    name: "get_assistant_stats",
    description: "Assistant KPIs: MCP calls today, last tool used, items scored today, urgency threshold, active rules.",
    input: {},
    readOnly: true,
    handler: async () => ({ data: await getAssistantStats(), link: settingsHref("mcp.activity") }),
  }),
  tool({
    name: "list_mcp_calls",
    description: "Recent MCP calls (tool, short args, ok/error/denied, time). Newest first.",
    input: {
      limit: z.number().int().min(1).max(100).optional().describe("Default 20."),
      status: z.enum(["ok", "error", "denied"]).optional(),
    },
    readOnly: true,
    handler: async (a) => ({ data: await listMcpCalls(a.limit ?? 20, a.status), link: settingsHref("mcp.activity") }),
  }),
  tool({
    name: "list_mcp_tools",
    description: "Tools Claude can use right now (only tools of modules whose widget is on the dashboard).",
    input: {},
    readOnly: true,
    handler: async () => ({
      data: (await (await import("../server")).exposedTools()).map(({ module, tool }) => ({ name: tool.name, module, destructive: !!tool.destructive, readOnly: !!tool.readOnly })),
      link: settingsHref("mcp.tools"),
    }),
  }),
  tool({
    name: "get_voice_briefing_settings",
    description: "Voice briefing settings: summary prompt, categories (with whether each module is on the dashboard), engine, voice, language, length, speed, model.",
    input: {},
    readOnly: true,
    handler: async () => {
      const s = await getBriefingSettings();
      return { data: { ...s, categories: await categoryStates(s) }, link: settingsHref("voice") };
    },
  }),
  tool({
    name: "update_voice_briefing_settings",
    description:
      "Change voice briefing settings. categories: map of category → on/off (news, projects, calendar, mail, reminders, reading, notes, assistant). No API keys here.",
    input: {
      prompt: z.string().min(10).max(4000).optional().describe("Summary prompt; variables {today} {time} {name} {categories}."),
      categories: z.partialRecord(z.enum(BRIEFING_CATEGORIES), z.boolean()).optional(),
      engine: z.enum(ENGINES).optional().describe("browser (free) or openai (OpenAI TTS; needs an OpenAI key set in the UI, never via MCP)."),
      voice: z.string().max(120).optional().describe(`Browser voice name, or for openai one of ${OPENAI_VOICES.join(", ")}; '' = default.`),
      language: z.enum(["en", "de"]).optional(),
      lengthSec: z.union([z.literal(30), z.literal(60), z.literal(120)]).optional().describe("Target length in seconds."),
      speed: z.number().min(0.7).max(1.5).optional(),
      model: z.enum(BRIEFING_MODELS).optional(),
      caption: z.boolean().optional().describe("Show the live caption while speaking."),
    },
    handler: async (a) => {
      const next = await updateBriefingSettings(a as never, "claude_mcp");
      return { data: { ...next, categories: await categoryStates(next) }, link: settingsHref("voice") };
    },
  }),
  tool({
    name: "get_briefing_text",
    description:
      "What the voice briefing would say right now, as text (same snapshot and prompt as the microphone). Replays the last one if it is under 2 minutes old.",
    input: { fresh: z.boolean().optional().describe("true = ignore the 2-minute cache.") },
    readOnly: true,
    handler: async (a) => {
      try {
        const r = await briefingText({ useCache: a.fresh ? false : true });
        return { data: r, link: "/" };
      } catch (e) {
        if (e instanceof BriefingError) return { error: e.message, link: e.link };
        throw e;
      }
    },
  }),
];
