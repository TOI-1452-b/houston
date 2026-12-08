// Client-side shapes of the service read models (Dates arrive as ISO strings).
import type { MilestoneView, TaskView, getTask, getProject } from "@/server/projects/service";

export type Serialized<T> = T extends Date
  ? string
  : T extends (infer U)[]
    ? Serialized<U>[]
    : T extends object
      ? { [K in keyof T]: Serialized<T[K]> }
      : T;

export type BoardTask = Serialized<TaskView>;
export type MilestoneItem = Serialized<MilestoneView>;
export type TaskDetail = Serialized<Awaited<ReturnType<typeof getTask>>>;
export type ProjectDetail = Serialized<Awaited<ReturnType<typeof getProject>>>;
export type Prefs = { tz: string; dateFormat: import("@/server/projects/rules").DateFormat };
export type Option = { id: number; name: string };
