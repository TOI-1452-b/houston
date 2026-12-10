// Settings modal over any other page (`/news?settings=news.rules`). The slot lives on the root layout:
// a catch-all inside the (app) route group would also claim /login, /setup and /dev and leave those
// pages without a complete route. Pages outside the app shell never show the modal.
import { SettingsSlot } from "../../(app)/settings/SettingsSlot";
import type { SectionParams } from "../../(app)/settings/sections";

const OUTSIDE_APP = new Set(["login", "setup", "forgot-password", "reset-password", "dev", "api", "mcp"]);

export default async function SettingsOverPage({
  params,
  searchParams,
}: {
  params: Promise<{ catchAll: string[] }>;
  searchParams: Promise<SectionParams>;
}) {
  const { catchAll } = await params;
  if (OUTSIDE_APP.has(catchAll[0] ?? "")) return null;
  return <SettingsSlot searchParams={searchParams} />;
}
