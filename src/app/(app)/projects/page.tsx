// Owned by milestone "4 · Projects & tasks" (VITA-98). Level 2 · Projects & tasks.
import Link from "next/link";
import { redirect } from "next/navigation";
import { Shell } from "@/components/shell/Shell";
import { Page, PageTitle } from "@/components/ui/layout";
import { Card, CardHeader, EmptyState, ProgressBar } from "@/components/ui/primitives";
import { requireModule } from "@/server/guards";
import { ToastProvider } from "@/components/projects/Toast";
import { NewTaskButton } from "@/components/projects/NewTaskButton";
import { DueTodayList, type DueRow } from "@/components/projects/DueTodayList";
import { LooseTaskPanel } from "@/components/projects/LooseTaskPanel";
import { isRoutine, statusTone, viewNeedsYear } from "@/components/projects/format";
import { getDatePrefs } from "@/lib/date-prefs";
import { formatDate, formatTime } from "@/lib/format-date";
import {
  dayInTz,
  dueTodayTasks,
  getPrefs,
  getProjectStats,
  getTask,
  listProjects,
  projectOptions,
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
  const [stats, rows, due, options, prefs, datePrefs] = await Promise.all([
    getProjectStats(now),
    listProjects({}, now),
    dueTodayTasks(now),
    projectOptions(),
    getPrefs(),
    getDatePrefs(),
  ]);
  // ux-rules 3.8: if any date on this page is outside this year, every date shows its year.
  const yearAlways = viewNeedsYear(
    [...rows.map((p) => p.nextMilestone?.targetDate), ...due.map((t) => t.dueAt)],
    now,
    prefs.tz,
  );
  const fmt = (d: Date | string) => formatDate(d, datePrefs, { now, year: yearAlways ? "always" : "auto" });
  const today = dayInTz(now, prefs.tz);
  const projects = rows.filter((p) => !isRoutine(p.status));
  const routines = rows.filter((p) => isRoutine(p.status));
  // Counted from the list below (routines apart), so the summary never contradicts the table.
  const active = projects.filter((p) => p.status !== "done").length;
  const atRisk = projects.filter((p) => p.status === "at_risk").length;
  const dueRows: DueRow[] = due.map((t) => {
    const d = t.dueAt ? dayInTz(t.dueAt, prefs.tz) : today;
    const overdue = d < today || (t.dueHasTime && !!t.dueAt && t.dueAt < now);
    return {
      id: t.id,
      title: t.title,
      projectName: t.projectName,
      href: t.link,
      overdue,
      timeLabel: d < today ? fmt(d) : t.dueHasTime && t.dueAt ? formatTime(t.dueAt, datePrefs) : "Today",
    };
  });

  return (
    <ToastProvider>
      <Shell crumbs={[{ label: "Projects & tasks" }]}>
        <Page>
          <PageTitle
            title="Projects & tasks"
            actions={<NewTaskButton projects={options} />}
            summary={
              <>
                {active} active {active === 1 ? "project" : "projects"}
                {atRisk > 0 && <span className="text-accent">, {atRisk} at risk</span>}
                {" · "}
                {stats.openTasks} open {stats.openTasks === 1 ? "task" : "tasks"}, {stats.dueToday} due today
              </>
            }
          />
          <Card aria-label="Projects">
            <div className={cn(COLS, "hidden pb-3 md:grid")} aria-hidden>
              <span className="lbl">Project</span>
              <span className="lbl">Status</span>
              <span className="lbl">Progress</span>
              <span className="lbl">Next milestone</span>
              <span className="lbl text-right">Open tasks</span>
            </div>
            {projects.length === 0 && <EmptyState text="No projects yet. Ask Claude to create one, or start with a task." />}
            {projects.map((p) => (
              <Link
                key={p.id}
                href={p.link}
                className={cn(
                  COLS,
                  "border-line grid text-text -mx-3 grid-cols-[minmax(0,1fr)_auto] items-center gap-y-2 rounded-[14px] border-t px-3 py-4 no-underline transition-colors duration-200 hover:bg-[#1C1C1B] md:py-5",
                )}
              >
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span title={p.name} className="line-clamp-2 text-[17px] break-words">
                    {p.name}
                  </span>
                  {p.description && (
                    <span title={p.description} className="text-muted truncate text-[13px]">
                      {p.description}
                    </span>
                  )}
                </span>
                <span className={cn("text-[13px]", statusTone(p.status))}>{p.statusLabel}</span>
                <span className="col-span-2 flex items-center gap-3 md:col-span-1">
                  <ProgressBar value={p.progress ?? 0} color={p.status === "at_risk" ? "#F08A6E" : undefined} />
                  <span className="num w-10 shrink-0 text-right font-mono text-[12px]">{p.progress == null ? "–" : `${p.progress}%`}</span>
                </span>
                <span className="text-muted col-span-2 flex min-w-0 items-baseline gap-2 text-[13px] md:col-span-1">
                  {p.nextMilestone ? (
                    <>
                      <span className="text-text truncate" title={p.nextMilestone.name}>
                        <span className="text-muted md:hidden">Next: </span>
                        {p.nextMilestone.name}
                      </span>
                      {p.nextMilestone.targetDate && (
                        <span className="num shrink-0 font-mono text-[12px]">{fmt(p.nextMilestone.targetDate)}</span>
                      )}
                    </>
                  ) : (
                    <span className="hidden md:inline">No open milestone</span>
                  )}
                  <span className="num ml-auto shrink-0 font-mono text-[12px] md:hidden">{openLabel(p.openTasks)}</span>
                </span>
                <span className="num text-muted hidden text-right font-mono text-[12px] md:block">{p.openTasks}</span>
              </Link>
            ))}
          </Card>

          {routines.length > 0 && (
            <Card aria-label="Routines">
              <CardHeader title="Routines" right={<span className="text-muted text-[12px]">Recurring work, no end date</span>} />
              {routines.map((p) => (
                <Link
                  key={p.id}
                  href={p.link}
                  className="border-line text-text -mx-3 flex items-center gap-4 rounded-[14px] border-t px-3 py-4 no-underline transition-colors duration-200 hover:bg-[#1C1C1B]"
                >
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span title={p.name} className="line-clamp-2 text-[17px] break-words">
                      {p.name}
                    </span>
                    {p.description && (
                      <span title={p.description} className="text-muted truncate text-[13px]">
                        {p.description}
                      </span>
                    )}
                  </span>
                  <span className="num text-muted shrink-0 font-mono text-[12px]">{openLabel(p.openTasks)}</span>
                </Link>
              ))}
            </Card>
          )}

          <Card aria-label="Due today">
            <CardHeader title="Due today" right={<span className="num text-muted font-mono text-[12px]">{dueRows.length}</span>} />
            <DueTodayList rows={dueRows} />
          </Card>
        </Page>
        {looseTask && <LooseTaskPanel task={JSON.parse(JSON.stringify(looseTask))} projects={options} prefs={prefs} />}
      </Shell>
    </ToastProvider>
  );
}

/** Desktop columns of the project table; phones stack name/status, progress, next milestone. */
const COLS =
  "gap-x-6 md:grid-cols-[minmax(0,2.4fr)_96px_minmax(0,1.4fr)_minmax(0,1.4fr)_80px]";

const openLabel = (n: number) => (
  <>
    {n} <span className="font-sans">open</span>
  </>
);
