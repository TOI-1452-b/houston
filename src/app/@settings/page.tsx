// Settings modal over the overview (`/?settings=…`). See ../(app)/settings/SettingsSlot.tsx.
import { SettingsSlot } from "../(app)/settings/SettingsSlot";
import type { SectionParams } from "../(app)/settings/sections";

export default function SettingsOverOverview({ searchParams }: { searchParams: Promise<SectionParams> }) {
  return <SettingsSlot searchParams={searchParams} />;
}
