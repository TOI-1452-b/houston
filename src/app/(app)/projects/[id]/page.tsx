// Owned by milestone "4 · Projects & tasks" (VITA-99). Level 3 project detail: Kanban, milestones, detail panel, activity.
import { notFound } from "next/navigation";
import { Shell } from "@/components/shell/Shell";
import { Page } from "@/components/ui/layout";
import { requireModule } from "@/server/guards";
import { getSetting } from "@/lib/settings";
import { ToastProvider } from "@/components/projects/Toast";
import { NewTaskButton } from "@/components/projects/NewTaskButton";
import { ProjectSettings } from "@/components/projects/ProjectSettings";
import { ProjectView } from "@/components/projects/ProjectView";
import type { ProjectDetail, TaskDetail } from "@/components/projects/types";
import { NotFoundError, getPrefs, getProject, getTask, projectOptions } from "@/server/projects";

const plain = <T,>(v: T) => JSON.parse(JSON.stringify(v));

export default async function ProjectDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  await requireModule("projects");
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const projectId = Number(id);
  if (!Number.isInteger(projectId)) notFound();
  const now = new Date();
  let data;
  try {
    data = await getProject(projectId, { activityLimit: 100 }, now);
  } catch (e) {
    if (e instanceof NotFoundError) notFound();
    throw e;
  }
  const taskId = Number(sp.task) || null;
  const msId = Number(sp.ms) || null;
  const [prefs, projects, activityOpen, task] = await Promise.all([
    getPrefs(),
    projectOptions(),
    getSetting<boolean>("projects.activityOpen", false),
    taskId ? getTask(taskId).catch(() => null) : null,
  ]);
  const p = data.project;

  return (
    <ToastProvider>
      <Shell crumbs={[{ label: "Projects", href: "/projects" }, { label: p.name }]}>
        <Page full>
          <ProjectView
            titleActions={
              <>
                <ProjectSettings
                  project={{
                    id: p.id,
                    name: p.name,
                    description: p.description,
                    status: p.status,
                    statusManual: p.statusManual,
                    progress: p.progress,
                    archived: !!p.archivedAt,
                  }}
                />
                <NewTaskButton projects={projects} defaultProjectId={p.id} label="+ Add task" />
              </>
            }
            data={plain(data) as ProjectDetail}
            selectedTask={task && task.projectId === p.id ? (plain(task) as TaskDetail) : null}
            selectedMilestoneId={msId}
            projects={projects}
            prefs={prefs}
            activityOpen={!!activityOpen}
            serverNow={now.toISOString()}
          />
        </Page>
      </Shell>
    </ToastProvider>
  );
}
