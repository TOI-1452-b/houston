// Owned by "2 · Overview (L1)". Settings › Modules & data (VITA-132).
// Shows which modules are on (= widget on the dashboard), where, and the separate "Delete module data".
import { Card, CardHeader, Chip, PillLink } from "@/components/ui/primitives";
import { MODULES } from "@/lib/modules";
import { ensureDefaultLayout, getActiveModules, getPlacement } from "@/server/dashboard";
import { moduleDataSummary } from "@/server/module-data";
import { DeleteModuleData } from "@/components/overview/DeleteModuleData";

export async function ModulesSection() {
  await ensureDefaultLayout();
  const [active, placement, data] = await Promise.all([getActiveModules(), getPlacement(), moduleDataSummary()]);

  return (
    <Card>
      <CardHeader
        title="Modules & data"
        titleClassName="text-text"
        right={
          <PillLink href="/?edit=1" size="sm">
            Edit dashboard
          </PillLink>
        }
      />
      <p className="text-muted m-0 pb-4 text-[13px] leading-relaxed">
        A module is on while its widget is on the dashboard (desktop or phone). Removing a widget pauses the module and
        keeps its data. Deleting data is separate and cannot be undone.
      </p>
      <ul className="m-0 flex list-none flex-col p-0">
        {MODULES.map((m) => {
          const on = active.has(m.id);
          const where = [...(placement[m.id] ?? [])].sort();
          const d = data[m.id];
          return (
            <li key={m.id} className="border-line flex flex-wrap items-center gap-x-4 gap-y-2 border-t py-3.5">
              <div className="flex min-w-[180px] flex-1 flex-col">
                <span className="text-[14px]">{m.label}</span>
                <span className="text-muted text-xs">
                  {m.alwaysOn
                    ? "Always on"
                    : where.length
                      ? `On the ${where.join(" and ")} dashboard`
                      : "Not on the dashboard"}
                  {d ? ` · ${d.count} ${d.count === 1 ? "item" : "items"} stored` : ""}
                </span>
              </div>
              <Chip tone={on ? "ok" : "muted"} dot>
                {on ? "On" : "Off"}
              </Chip>
              {d && <DeleteModuleData module={m.id} label={m.label} what={d.what} disabled={d.count === 0} />}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
