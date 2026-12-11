// Task actions used by notifications: the signed "Mark done" mail link and Telegram "Done" on a
// task reminder. The only write goes through the Projects service.
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { tasks } from "@/db/schema";
import { completeTask as completeTaskInService } from "@/server/projects/service";

/**
 * Signed "Mark done" link and Telegram "Done": goes through the Projects service so positions,
 * completed_at, project status and the activity log (actor System) behave like a board move.
 */
export async function completeTask(id: number): Promise<"done" | "already" | "missing"> {
  const [t] = await db.select({ id: tasks.id, status: tasks.status }).from(tasks).where(eq(tasks.id, id));
  if (!t) return "missing";
  if (t.status === "done") return "already";
  await completeTaskInService(id, { actor: "system" });
  return "done";
}
