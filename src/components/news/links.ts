// Plain helpers shared by the News server page and client components.

/** Deep link to a task: the project's board with the task panel open (same URL as ⌘K and notifications). */
export const taskHref = (taskId: number, projectId: number | null) =>
  projectId ? `/projects/${projectId}?task=${taskId}` : `/projects?task=${taskId}`;
