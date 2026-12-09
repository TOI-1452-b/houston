// Settings (VITA-113). Each section lives in ./sections/<id>.tsx so modules can own theirs
// (notifications → Reminders milestone, voice → Assistant milestone, mcp → Assistant milestone).
import { Shell } from "@/components/shell/Shell";
import { SaveBar, SettingsSaveProvider } from "@/components/settings/save-context";
import { Page, PageTitle, SideNav } from "@/components/ui/layout";
import { SETTINGS_SECTIONS } from "@/lib/settings-sections";
import { SECTION_COMPONENTS } from "./sections";

export default async function SettingsPage() {
  return (
    <SettingsSaveProvider>
      <Shell crumbs={[{ label: "Settings" }]}>
        <Page>
          <PageTitle title="Settings" actions={<SaveBar />} />
          <div className="flex flex-col gap-6 md:flex-row md:gap-10">
            <SideNav items={SETTINGS_SECTIONS.map((s) => ({ id: s.id, label: s.name }))} />
            <div className="flex max-w-[880px] min-w-0 flex-1 flex-col gap-4">
              {SETTINGS_SECTIONS.map((s) => {
                const Section = SECTION_COMPONENTS[s.id];
                return (
                  <section key={s.id} id={s.id} className="scroll-mt-16 md:scroll-mt-6">
                    <Section />
                  </section>
                );
              })}
            </div>
          </div>
        </Page>
      </Shell>
    </SettingsSaveProvider>
  );
}
