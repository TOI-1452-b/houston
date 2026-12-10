// The settings modal over any page (rendered by the `@settings` slot of the app layout while the URL
// has `?settings=…`). Every section of an active module is rendered once and streams in on its
// own; the modal shows the selected one. Sections live in ./sections/<id>.tsx (owner in each file).
import { Suspense } from "react";
import { SettingsSaveProvider } from "@/components/settings/save-context";
import { SettingsModal, SettingsPane } from "@/components/settings/SettingsModal";
import { Skeleton } from "@/components/ui/primitives";
import { DatePrefsProvider } from "@/components/ui/date";
import { getDatePrefs } from "@/lib/date-prefs";
import { SETTINGS_PARAM, SETTINGS_SECTIONS } from "@/lib/settings-sections";
import { getActiveModules } from "@/server/dashboard";
import { getViewer } from "@/server/auth/session";
import { devBypass } from "@/server/auth/rules";
import { isSetupComplete } from "@/server/auth/state";
import { SECTION_COMPONENTS, type SectionParams } from "./sections";

export async function SettingsSlot({ searchParams }: { searchParams: Promise<SectionParams> }) {
  const params = await searchParams;
  if (params[SETTINGS_PARAM] === undefined) return null;
  // The slot renders next to the page, not inside the app layout's owner check: check it here too.
  if (!devBypass()) {
    const [{ viewer }, done] = await Promise.all([getViewer(), isSetupComplete()]);
    if (viewer !== "owner" || !done) return null;
  }
  const [active, datePrefs] = await Promise.all([getActiveModules(), getDatePrefs()]);
  const sections = SETTINGS_SECTIONS.filter((s) => !s.module || active.has(s.module));
  return (
    <DatePrefsProvider prefs={datePrefs}>
      <SettingsSaveProvider>
        <SettingsModal sections={sections}>
          {sections.map((s) => {
            const Section = SECTION_COMPONENTS[s.id];
            return (
              <SettingsPane key={s.id} id={s.id}>
                <Suspense fallback={<SectionLoading />}>
                  <Section params={params} />
                </Suspense>
              </SettingsPane>
            );
          })}
        </SettingsModal>
      </SettingsSaveProvider>
    </DatePrefsProvider>
  );
}

function SectionLoading() {
  return (
    <div className="flex flex-col gap-3" role="status" aria-label="Loading…">
      <Skeleton className="h-5 w-48" />
      <Skeleton className="h-12 w-full" />
      <Skeleton className="h-12 w-full" />
    </div>
  );
}
