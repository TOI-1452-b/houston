// Owned by milestone "4 · Projects & tasks" (VITA-98). Level 2 · Projects & tasks.
import Link from "next/link";
import { redirect } from "next/navigation";
import { Shell } from "@/components/shell/Shell";
import { Page, PageTitle } from "@/components/ui/layout";
import { Card, CardHeader, EmptyState, KpiCard, KpiRow, ProgressBar } from "@/components/ui/primitives";
import { requireModule } from "@/server/guards";
import { ToastProvider } from "@/components/projects/Toast";
import { NewTaskButton } from "@/components/projects/NewTaskButton";
import { DueTodayList, type DueRow } from "@/components/projects/DueTodayList";
import { LooseTaskPanel } from "@/components/projects/LooseTaskPanel";
import { fmtShort, statusTone } from "@/components/projects/format";
import {
  dayInTz,
  dueTodayTasks,
  getPrefs,
  getProjectStats,
  getTask,
  listProjects,
  projectOptions,
  shortDate,
  timeInTz,
  NotFoundError,
} from "@/server/projects";
import { cn } from "@/lib/cn";

export default async function ProjectsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await requireModule("projects");
  const sp = await searchParams;
  const taskParam = Number(sp.task) || null;
  let looseTask: Awaited<ReturnType<typeof getTask>> | null = null;
  if (taskParam) {
    try {
      looseTask = await getTask(taskParam);
    } catch (e) {
      if (!(e instanceof NotFoundError)) throw e;
    }
    if (looseTask?.projectId) redirect(`/projects/${looseTask.projectId}?task=${taskParam}`);
  }

  const now = new Date();
  const [stats, rows, due, options, prefs] = await Promise.all([
    getProjectStats(now),
    listProjects({}, now),
    dueTodayTasks(now),
    projectOptions(),
    getPrefs(),
  ]);
  const today = dayInTz(now, prefs.tz);
  const dueRows: DueRow[] = due.map((t) => {
    const d = t.dueAt ? dayInTz(t.dueAt, prefs.tz) : today;
    const overdue = d < today || (t.dueHasTime && !!t.dueAt && t.dueAt < now);
    return {
      id: t.id,
      title: t.title,
      projectName: t.projectName,
      href: t.link,
      overdue,
      timeLabel: d < today ? shortDate(d) : t.dueHasTime && t.dueAt ? timeInTz(t.dueAt, prefs.tz) : "today",
    };
  });

  return (
    <ToastProvider>
      <Shell crumbs={[{ label: "Projects & tasks" }]}>
        <Page>
          <PageTitle title="Projects & tasks" actions={<NewTaskButton projects={options} />} />
          <KpiRow>
            <KpiCard label="Active projects" value={stats.activeProjects} />
            <KpiCard label="Open tasks" value={stats.openTasks} />
            <KpiCard label="Due today" value={stats.dueToday} />
            <KpiCard label="At risk" value={stats.atRisk} accent />
          </KpiRow>

          <Card aria-label="Projects" className="overflow-x-auto">
            <div className="min-w-[820px]">
              <div className="grid grid-cols-[minmax(0,2.4fr)_100px_minmax(0,1.6fr)_minmax(0,1.2fr)_70px_24px] gap-6 pb-3">
                <span className="lbl">Project</span>
                <span className="lbl">Status</span>
                <span className="lbl">Progress</span>
                <span className="lbl">Next milestone</span>
                <span className="lbl">Open</span>
                <span />
              </div>
              {rows.length === 0 && <EmptyState text="No projects yet. Claude can create one via MCP, or add a task first." />}
              {rows.map((p) => (
                <Link
                  key={p.id}
                  href={p.link}
                  className="border-line text-text -mx-3 grid grid-cols-[minmax(0,2.4fr)_100px_minmax(0,1.6fr)_minmax(0,1.2fr)_70px_24px] items-center gap-6 rounded-[14px] border-t px-3 py-5 no-underline transition-colors duration-200 hover:bg-[#1C1C1B]"
                >
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="truncate text-[17px]">{p.name}</span>
                    {p.description && <span className="text-muted truncate text-[13px]">{p.description}</span>}
                  </span>
                  <span className={cn("lbl", statusTone(p.status))}>{p.statusLabel}</span>
                  <span className="flex items-center gap-3">
                    {p.progress == null ? (
                      <>
                        <ProgressBar value={0} />
                        <span className="w-9 font-mono text-[12px]">—</span>
                      </>
                    ) : (
                      <>
                        <ProgressBar value={p.progress} color={p.status === "at_risk" ? "#F08A6E" : undefined} />
                        <span className="w-9 font-mono text-[12px]">{p.progress}%</span>
                      </>
                    )}
                  </span>
                  <span className="truncate font-mono text-[12px]">
                    {p.nextMilestone
                      ? `${p.nextMilestone.name}${p.nextMilestone.targetDate ? ` · ${fmtShort(p.nextMilestone.targetDate, prefs.dateFormat)}` : ""}`
                      : "—"}
                  </span>
                  <span className="text-muted font-mono text-[12px]">{p.openTasks}</span>
                  <span className="text-muted font-mono" aria-hidden>
                    →
                  </span>
                </Link>
              ))}
            </div>
          </Card>

          <Card aria-label="Due today">
            <CardHeader title="Due today" right={<span className="lbl">{dueRows.length}</span>} />
            <DueTodayList rows={dueRows} />
          </Card>
        </Page>
        {looseTask && <LooseTaskPanel task={JSON.parse(JSON.stringify(looseTask))} projects={options} prefs={prefs} />}
      </Shell>
    </ToastProvider>
  );
}
