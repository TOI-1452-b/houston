import type { z } from "zod";
import type { ModuleId } from "@/lib/modules";

export type ToolResult = {
  /** Plain data returned to Claude as JSON text. */
  data?: unknown;
  /** Optional deep link into the dashboard, e.g. "/projects/3". Made absolute by the server. */
  link?: string;
  error?: string;
};

export type ToolDef<S extends z.ZodRawShape = z.ZodRawShape> = {
  name: string;
  description: string;
  /** zod raw shape for the input. Use `{}` for no input. */
  input: S;
  /** Destructive tools must require `confirm: true` in input (guardrails enforce it). */
  destructive?: boolean;
  /** For destructive tools: what would be deleted. Returned when `confirm` is not true. */
  preview?: (args: z.infer<z.ZodObject<S>>) => Promise<ToolResult>;
  readOnly?: boolean;
  handler: (args: z.infer<z.ZodObject<S>>) => Promise<ToolResult>;
};

export type ToolGroup = { module: ModuleId | "core"; tools: ToolDef[] };
