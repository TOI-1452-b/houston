// Owned by milestone "4 · Projects & tasks" (VITA-98). Level 2 · Projects & tasks.
import Link from "next/link";
import { redirect } from "next/navigation";
import { Shell } from "@/components/shell/Shell";
import { Page, PageTitle, ScrollArea } from "@/components/ui/layout";
import { Card, CardHeader, EmptyState, ProgressBar } from "@/components/ui/primitives";
import { requireModule } from "@/server/guards";
import { ToastProvider } from "@/components/projects/Toast";
import { NewTaskButton } from "@/components/projects/NewTaskButton";
import { NewProjectButton } from "@/components/projects/NewProjectButton";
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
  const [stats, allRows, due, options, prefs, datePrefs] = await Promise.all([
    getProjectStats(now),
    listProjects({ includeArchived: true }, now),
    dueTodayTasks(now),
    projectOptions(),
    getPrefs(),
    getDatePrefs(),
  ]);
  const showArchived = sp.archived === "1";
  const archived = allRows.filter((p) => p.archived);
  const rows = allRows.filter((p) => !p.archived);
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
  const overdueCount = dueRows.filter((r) => r.overdue).length;
  const todayCount = dueRows.length - overdueCount;
  const archivedHref = showArchived ? "/projects" : "/projects?archived=1";

  return (
    <ToastProvider>
      <Shell crumbs={[{ label: "Projects & tasks" }]}>
        {/* Desktop (xl): the cards fill the screen and their lists scroll inside; below that the page scrolls. */}
        <Page className="xl:h-full xl:min-h-0 xl:pb-6">
          <PageTitle
            title="Projects & tasks"
            actions={
              <>
                <NewProjectButton />
                <NewTaskButton projects={options} />
              </>
            }
            summary={
              <>
                {active} active {active === 1 ? "project" : "projects"}
                {atRisk > 0 && <span className="text-accent">, {atRisk} at risk</span>}
                {" · "}
                {stats.openTasks} open {stats.openTasks === 1 ? "task" : "tasks"}
                {overdueCount > 0 && <span className="text-accent">, {overdueCount} overdue</span>}
                {todayCount > 0 && `, ${todayCount} due today`}
              </>
            }
          />
          <div className="grid gap-6 xl:min-h-0 xl:flex-1 xl:grid-cols-[minmax(0,1fr)_360px]">
            <Card aria-label="Projects" className="xl:min-h-0">
              <div className={cn(COLS, "border-line hidden border-b pb-3 md:grid")} aria-hidden>
                <span className="lbl">Project</span>
                <span className="lbl">Status</span>
                <span className="lbl">Progress</span>
                <span className="lbl">Next milestone</span>
                <span className="lbl text-right">Open tasks</span>
              </div>
              {projects.length === 0 && !showArchived ? (
                <EmptyState text="No projects yet. Create one to plan milestones and tasks on a board." action={<NewProjectButton variant="primary" />} />
              ) : (
                <ScrollArea label="Projects list" className="-mx-3 px-3 xl:flex-1">
                  {projects.map((p, i) => (
                    <ProjectRow key={p.id} p={p} fmt={fmt} first={i === 0} />
                  ))}
                  {showArchived &&
                    archived.map((p, i) => <ProjectRow key={p.id} p={p} fmt={fmt} first={i === 0 && projects.length === 0} archived />)}
                </ScrollArea>
              )}
              {archived.length > 0 && (
                <div className="border-line border-t pt-3">
                  <Link href={archivedHref} scroll={false} className="text-muted hover:text-text text-[12px] no-underline hover:underline">
                    {showArchived ? "Hide archived projects" : `Show ${archived.length} archived ${archived.length === 1 ? "project" : "projects"}`}
                  </Link>
                </div>
              )}
            </Card>

            <div className="flex min-w-0 flex-col gap-6 xl:min-h-0">
              <Card aria-label="Due" className="xl:min-h-0 xl:flex-1">
                <CardHeader
                  title={overdueCount > 0 ? "Overdue and due today" : "Due today"}
                  right={<span className="num text-muted font-mono text-[12px]">{dueRows.length}</span>}
                />
                <DueTodayList rows={dueRows} />
              </Card>

              {routines.length > 0 && (
                <Card aria-label="Routines" className="xl:max-h-[40%] xl:min-h-0 xl:shrink-0">
                  <CardHeader title="Routines" />
                  <ScrollArea label="Routines list" className="-mx-3 px-3 xl:flex-1">
                    {routines.map((p) => (
                      <Link
                        key={p.id}
                        href={p.link}
                        title={p.description ?? undefined}
                        className="text-text hover:bg-card-hover focus-visible:outline-accent before:bg-line relative -mx-3 flex items-center gap-4 rounded-[14px] px-3 py-3 no-underline transition-colors duration-150 before:absolute before:inset-x-3 before:top-0 before:h-px first:before:hidden focus-visible:outline-2"
                      >
                        <span title={p.name} className="line-clamp-2 min-w-0 flex-1 text-[15px] break-words">
                          {p.name}
                        </span>
                        <span className="text-muted shrink-0 text-[12px]">{openLabel(p.openTasks)}</span>
                      </Link>
                    ))}
                  </ScrollArea>
                </Card>
              )}
            </div>
          </div>
        </Page>
        {looseTask && <LooseTaskPanel task={JSON.parse(JSON.stringify(looseTask))} projects={options} prefs={prefs} />}
      </Shell>
    </ToastProvider>
  );
}

type Row = Awaited<ReturnType<typeof listProjects>>[number];

/** One project in the table: name + description, status, progress, next milestone, open tasks. */
function ProjectRow({ p, fmt, first, archived }: { p: Row; fmt: (d: Date | string) => string; first: boolean; archived?: boolean }) {
  return (
    <Link
      href={p.link}
      className={cn(
        COLS,
        "text-text hover:bg-card-hover focus-visible:outline-accent relative -mx-3 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-y-2 rounded-[14px] px-3 py-4 no-underline transition-colors duration-150 focus-visible:outline-2",
        // Straight divider inset from the rounded hover shape.
        !first && "before:bg-line before:absolute before:inset-x-3 before:top-0 before:h-px",
        archived && "opacity-60",
      )}
    >
      <span className="flex min-w-0 flex-col gap-0.5">
        <span title={p.name} className="line-clamp-2 text-[16px] break-words">
          {p.name}
        </span>
        {p.description && (
          <span title={p.description} className="text-muted truncate text-[13px]">
            {p.description}
          </span>
        )}
      </span>
      <span className={cn("text-[13px]", archived ? "text-muted" : statusTone(p.status))}>{archived ? "Archived" : p.statusLabel}</span>
      <span className={cn("col-span-2 items-center gap-3 md:col-span-1 md:flex", p.progress == null ? "hidden" : "flex")}>
        {p.progress == null ? (
          <span role="img" aria-label="No progress yet" className="text-faint text-[13px]" title="No milestones to measure progress">
            –
          </span>
        ) : (
          <>
            <ProgressBar value={p.progress} color={p.status === "at_risk" && !archived ? "#F08A6E" : undefined} />
            <span className="num w-10 shrink-0 text-right font-mono text-[12px]">{p.progress}%</span>
          </>
        )}
      </span>
      <span className="text-muted col-span-2 flex min-w-0 items-baseline gap-2 text-[13px] md:col-span-1">
        {p.nextMilestone ? (
          <>
            <span className="text-text truncate" title={p.nextMilestone.name}>
              <span className="text-muted md:hidden">Next: </span>
              {p.nextMilestone.name}
            </span>
            {p.nextMilestone.targetDate && <span className="num shrink-0 font-mono text-[12px]">{fmt(p.nextMilestone.targetDate)}</span>}
          </>
        ) : (
          <span role="img" aria-label="No open milestone" className="text-faint hidden md:inline" title="No open milestone">
            –
          </span>
        )}
        <span className="ml-auto shrink-0 text-[12px] md:hidden">{openLabel(p.openTasks)}</span>
      </span>
      <span className="num text-muted hidden text-right font-mono text-[12px] md:block">{p.openTasks}</span>
    </Link>
  );
}

/** Desktop columns of the project table; phones stack name/status, progress, next milestone. */
const COLS =
  "gap-x-5 md:grid-cols-[minmax(0,2.4fr)_88px_minmax(0,1.2fr)_minmax(0,1.4fr)_72px]";

const openLabel = (n: number) => (
  <>
    <span className="num font-mono">{n}</span> open
  </>
);
