"use client";
import { usePathname, useRouter } from "next/navigation";
import { useEffect } from "react";
import { TaskPanel } from "./DetailPanel";
import type { Option, Prefs, TaskDetail } from "./types";

/** Task panel on /projects for tasks without a project (`/projects?task=12`). Fixed on the right. */
export function LooseTaskPanel({ task, projects, prefs }: { task: TaskDetail; projects: Option[]; prefs: Prefs }) {
  const router = useRouter();
  const pathname = usePathname();
  const close = () => router.replace(pathname, { scroll: false });
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && !document.querySelector("dialog[open]") && router.replace(pathname, { scroll: false });
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [router, pathname]);
  return (
    <div className="md:fixed md:top-[73px] md:right-0 md:bottom-0 md:z-30 md:flex">
      <TaskPanel key={task.id} task={task} milestones={[]} projects={projects} prefs={prefs} onClose={close} />
    </div>
  );
}
