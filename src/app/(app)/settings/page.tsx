// Settings (VITA-113). Each section lives in ./sections/<id>.tsx so modules can own theirs
// (notifications → Reminders milestone, voice → Assistant milestone, mcp → Assistant milestone).
import { Shell } from "@/components/shell/Shell";
import { SaveBar, SettingsSaveProvider } from "@/components/settings/save-context";
import { SideNav } from "@/components/ui/layout";
import { SETTINGS_SECTIONS } from "@/lib/settings-sections";
import { SECTION_COMPONENTS } from "./sections";

export default async function SettingsPage() {
  return (
    <SettingsSaveProvider>
      <Shell crumbs={[{ label: "Settings" }]} actions={<SaveBar />}>
        <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-6 px-[clamp(20px,5vw,64px)] pt-10 pb-20 md:flex-row md:gap-10">
          <SideNav items={SETTINGS_SECTIONS.map((s) => ({ id: s.id, label: s.name }))} />
          <div className="flex min-w-0 flex-1 flex-col gap-4">
            <h1 className="big pb-2 text-[40px]">Settings</h1>
            {SETTINGS_SECTIONS.map((s) => {
              const Section = SECTION_COMPONENTS[s.id];
              return (
                <section key={s.id} id={s.id} className="scroll-mt-6">
                  <Section />
                </section>
              );
            })}
          </div>
        </div>
      </Shell>
    </SettingsSaveProvider>
  );
}
