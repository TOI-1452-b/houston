// Owned by milestone "4 · Projects & tasks". ⌘K search results for Projects & tasks.
import { and, asc, ilike, isNull, or, eq } from "drizzle-orm";
import { db } from "@/db";
import { projects, tasks } from "@/db/schema";
import type { SearchProvider } from "./types";

const like = (q: string) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

export const projectsSearch: SearchProvider = {
  module: "projects",
  async search(q) {
    const term = q.trim();
    if (!term) return [];
    const code = term.match(/^task[-\s]?(\d+)$/i);
    const [ps, ts] = await Promise.all([
      db
        .select({ id: projects.id, name: projects.name, description: projects.description })
        .from(projects)
        .where(and(isNull(projects.archivedAt), or(ilike(projects.name, like(term)), ilike(projects.description, like(term)))))
        .orderBy(asc(projects.sort))
        .limit(5),
      db
        .select({ id: tasks.id, title: tasks.title, status: tasks.status, projectId: tasks.projectId, projectName: projects.name })
        .from(tasks)
        .leftJoin(projects, eq(tasks.projectId, projects.id))
        .where(
          and(
            or(isNull(tasks.projectId), isNull(projects.archivedAt)),
            code ? eq(tasks.id, Number(code[1])) : ilike(tasks.title, like(term)),
          ),
        )
        .orderBy(asc(tasks.status), asc(tasks.id))
        .limit(8),
    ]);
    return [
      ...ps.map((p) => ({
        id: `project-${p.id}`,
        title: p.name,
        subtitle: p.description ?? undefined,
        href: `/projects/${p.id}`,
        group: "Projects",
      })),
      ...ts.map((t) => ({
        id: `task-${t.id}`,
        title: t.title,
        subtitle: [`TASK-${String(t.id).padStart(2, "0")}`, t.projectName, t.status === "done" ? "done" : null].filter(Boolean).join(" · "),
        href: t.projectId ? `/projects/${t.projectId}?task=${t.id}` : `/projects?task=${t.id}`,
        group: "Tasks",
      })),
    ];
  },
};
