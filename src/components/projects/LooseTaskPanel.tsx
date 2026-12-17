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
    // Desktop: floats over the cards at the page edge with the cards' top and bottom: below the title row
    // (header h-16 + pt-10 + title row min-h-10 + gap-6 = 10.5rem, so it never covers "New task",
    // ux-rules 5.4) down to the page's bottom padding (pb-6). Fixed height, content scrolls inside.
    <div className="md:fixed md:top-[10.5rem] md:right-[clamp(20px,5vw,64px)] md:bottom-6 md:z-30 md:flex md:[&>aside]:ml-0 md:[&>aside]:shadow-overlay">
      <TaskPanel key={task.id} task={task} milestones={[]} projects={projects} prefs={prefs} onClose={close} />
    </div>
  );
}
