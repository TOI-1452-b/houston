// Owned by milestone "4 · Projects & tasks" (VITA-99). Level 3 project detail: Kanban, milestones, detail panel, activity.
import { notFound } from "next/navigation";
import { Shell } from "@/components/shell/Shell";
import { Page } from "@/components/ui/layout";
import { requireModule } from "@/server/guards";
import { ToastProvider } from "@/components/projects/Toast";
import { NewTaskButton } from "@/components/projects/NewTaskButton";
import { ProjectSettings } from "@/components/projects/ProjectSettings";
import { ProjectView } from "@/components/projects/ProjectView";
import type { ProjectDetail, TaskDetail } from "@/components/projects/types";
import { NotFoundError, getPrefs, getProject, getTask, projectOptions } from "@/server/projects";
import { inboundUnreadCount, listInbound } from "@/server/projects/inbound";
import { projectContacts } from "@/server/contacts/service";
import { isModuleActive } from "@/server/dashboard";
import type { InboxData } from "@/components/projects/InboxPanel";
import { projectAgentsSummary } from "@/server/agents/service";

/** The project inbox (mail from assigned contacts) only exists while the mail module is on. */
async function loadInbox(projectId: number): Promise<InboxData | null> {
  if (!(await isModuleActive("mail"))) return null;
  const [list, unread, contacts] = await Promise.all([
    listInbound({ projectId, limit: 100 }),
    inboundUnreadCount(projectId),
    projectContacts(projectId),
  ]);
  return {
    items: list.items.map((i) => ({
      id: i.id,
      title: i.title,
      snippet: i.snippet,
      actorName: i.actorName,
      actorAddress: i.actorAddress,
      link: i.link,
      occurredAt: i.occurredAt.toISOString(),
      readAt: i.readAt?.toISOString() ?? null,
    })),
    total: list.total,
    unread,
    contacts: contacts.map((c) => ({ id: c.id, name: c.name, primaryAddress: c.primaryAddress, addresses: c.addresses })),
  };
}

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
  const [prefs, projects, task, inbox, agents] = await Promise.all([
    getPrefs(),
    projectOptions(projectId),
    taskId ? getTask(taskId).catch(() => null) : null,
    loadInbox(projectId),
    projectAgentsSummary(projectId),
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
                  taskCount={data.tasks.length}
                />
                <NewTaskButton projects={projects} defaultProjectId={p.id} />
              </>
            }
            data={plain(data) as ProjectDetail}
            selectedTask={task && task.projectId === p.id ? (plain(task) as TaskDetail) : null}
            selectedMilestoneId={msId}
            projects={projects}
            prefs={prefs}
            serverNow={now.toISOString()}
            inbox={inbox}
            agents={agents}
          />
        </Page>
      </Shell>
    </ToastProvider>
  );
}
