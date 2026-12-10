// Owned by "2 · Overview (L1)". Settings › Dashboard and modules (VITA-132).
// Shows which modules are on (= widget on the dashboard), where, and the separate "Delete module data".
import { Chip, PillLink } from "@/components/ui/primitives";
import { SettingRow, SettingsBlock } from "@/components/settings/rows";
import { MODULES } from "@/lib/modules";
import { metaLine } from "@/components/ui/text";
import { ensureDefaultLayout, getActiveModules, getPlacement } from "@/server/dashboard";
import { moduleDataSummary } from "@/server/module-data";
import { DeleteModuleData } from "@/components/overview/DeleteModuleData";

export async function ModulesSection() {
  await ensureDefaultLayout();
  const [active, placement, data] = await Promise.all([getActiveModules(), getPlacement(), moduleDataSummary()]);

  return (
    <SettingsBlock
      id="modules-list"
      title="Modules"
      description="A module is on while its widget is on the dashboard (desktop or phone). Removing a widget pauses the module and keeps its data. Deleting data is separate and cannot be undone."
      action={
        <PillLink href="/?edit=1" size="sm">
          Edit dashboard
        </PillLink>
      }
    >
      <div id="modules-delete" className="flex flex-col">
        {MODULES.map((m) => {
          const on = active.has(m.id);
          const where = [...(placement[m.id] ?? [])].sort();
          const d = data[m.id];
          return (
            <SettingRow
              key={m.id}
              title={m.label}
              description={metaLine(
                m.alwaysOn
                  ? "Always on"
                  : where.length
                    ? `On the ${where.join(" and ")} dashboard`
                    : "Not on the dashboard",
                d ? `${d.count} ${d.count === 1 ? "item" : "items"} stored` : null,
              )}
            >
              <Chip tone={on ? "ok" : "muted"} dot>
                {on ? "On" : "Off"}
              </Chip>
              {d && <DeleteModuleData module={m.id} label={m.label} what={d.what} disabled={d.count === 0} />}
            </SettingRow>
          );
        })}
      </div>
    </SettingsBlock>
  );
}
