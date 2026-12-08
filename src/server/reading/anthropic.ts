// Anthropic client for Reading (covers, summaries). Only used when a key is set in Settings.
import Anthropic from "@anthropic-ai/sdk";
import { getSetting } from "@/lib/settings";

export const HAIKU = "claude-haiku-5-5";
export const SONNET = "claude-sonnet-5-5";

/** USD per million tokens (input, output). */
const PRICES: Record<string, [number, number]> = {
  [HAIKU]: [0.1, 0.5],
  [SONNET]: [2, 10],
};

export function costUsd(model: string, input: number, output: number) {
  const [i, o] = PRICES[model] ?? [0, 0];
  return (input * i + output * o) / 1_000_000;
}

export async function anthropicKey(): Promise<string | null> {
  try {
    const k = await getSetting<string | null>("anthropic.apiKey", null);
    if (k) return k;
  } catch {}
  return process.env.ANTHROPIC_API_KEY || null;
}

export async function getAnthropic(): Promise<Anthropic | null> {
  const key = await anthropicKey();
  return key ? new Anthropic({ apiKey: key }) : null;
}

export function textOf(content: { type: string }[]): string {
  return content
    .filter((b): b is { type: "text"; text: string } => b.type === "text")
    .map((b) => b.text)
    .join("");
}
