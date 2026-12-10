// Settings modal over the overview (`/?settings=…`). See ../settings/SettingsSlot.tsx.
import { SettingsSlot } from "../settings/SettingsSlot";
import type { SectionParams } from "../settings/sections";

export default function SettingsOverOverview({ searchParams }: { searchParams: Promise<SectionParams> }) {
  return <SettingsSlot searchParams={searchParams} />;
}
