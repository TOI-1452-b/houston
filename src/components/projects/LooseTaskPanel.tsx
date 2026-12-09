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
    // Desktop: floats over the list at the page edge, starting below the title row (header 73 px +
    // 40 px + title block + 24 px) so it never covers "New task" (ux-rules 5.4).
    <div className="md:fixed md:top-[191px] md:right-[clamp(20px,5vw,64px)] md:bottom-6 md:z-30 md:flex md:items-start md:[&>aside]:ml-0 md:[&>aside]:shadow-[0_24px_60px_rgba(0,0,0,.55)]">
      <TaskPanel key={task.id} task={task} milestones={[]} projects={projects} prefs={prefs} onClose={close} />
    </div>
  );
}
