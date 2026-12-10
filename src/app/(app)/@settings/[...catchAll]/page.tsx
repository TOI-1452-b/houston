// Settings modal over any other page (`/news?settings=news.rules`). See ../../settings/SettingsSlot.tsx.
import { SettingsSlot } from "../../settings/SettingsSlot";
import type { SectionParams } from "../../settings/sections";

export default function SettingsOverPage({ searchParams }: { searchParams: Promise<SectionParams> }) {
  return <SettingsSlot searchParams={searchParams} />;
}
