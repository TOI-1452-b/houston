"use server";
// Server actions for Settings › Hermes agents and the agent runs on project/task pages (VITA-154).
// Keys are write-only: they go in, only masks come out. Owner only.
import { revalidatePath } from "next/cache";
import { logSettingsChange } from "@/server/auth/keys";
import { assertOwnerOrDevBypass } from "@/server/auth/session";
import {
  clearApiKey,
  getHermesPublic,
  removeProfileKey,
  saveApiKey,
  saveBaseUrl,
  saveEnabled,
  saveProfileDescription,
  saveProfileKey,
  type ConnectionTest,
  type HermesPublic,
} from "./config";
import { normalizeBaseUrl } from "./hermes";
import {
  dispatchAgent,
  listAgents,
  runView,
  stopAgent,
  testConnection,
  type RunView,
} from "./service";
import { addAgentToProject, assignAgentToTask, removeAgentFromProject } from "./team";

type Result<T = unknown> = { ok: true; data: T } | { ok: false; error: string };

async function run<T>(fn: () => Promise<T>, refresh = false): Promise<Result<T>> {
  try {
    const data = await fn();
    if (refresh) revalidatePath("/", "layout");
    return { ok: true, data };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** Saves URL / key (empty key = keep). Returns the public view. */
export async function saveHermesAction(input: { baseUrl: string; apiKey?: string }): Promise<Result<HermesPublic>> {
  await assertOwnerOrDevBypass();
  return run(async () => {
    const before = await getHermesPublic();
    const url = normalizeBaseUrl(input.baseUrl);
    const changed: string[] = [];
    if (url !== before.baseUrl) {
      await saveBaseUrl(url);
      changed.push("Hermes address");
    }
    if (input.apiKey?.trim()) {
      await saveApiKey(input.apiKey);
      changed.push("Hermes API key");
    }
    await logSettingsChange(changed);
    return getHermesPublic();
  }, true);
}

export async function setHermesEnabledAction(on: boolean): Promise<Result<HermesPublic>> {
  await assertOwnerOrDevBypass();
  return run(async () => {
    await saveEnabled(on);
    await logSettingsChange([on ? "Hermes agents on" : "Hermes agents off"]);
    return getHermesPublic();
  }, true);
}

export async function removeHermesKeyAction(): Promise<Result<HermesPublic>> {
  await assertOwnerOrDevBypass();
  return run(async () => {
    await clearApiKey();
    await logSettingsChange(["Hermes API key removed"]);
    return getHermesPublic();
  }, true);
}

/** Tests the form's values (unsaved ones too; empty key = the stored key). Never saves the key. */
export async function testHermesAction(input: { baseUrl: string; apiKey?: string }): Promise<Result<ConnectionTest>> {
  await assertOwnerOrDevBypass();
  return run(async () => testConnection({ baseUrl: normalizeBaseUrl(input.baseUrl), apiKey: input.apiKey?.trim() || undefined }));
}

export async function saveProfileKeyAction(profile: string, key: string, description?: string): Promise<Result<HermesPublic>> {
  await assertOwnerOrDevBypass();
  return run(async () => {
    await saveProfileKey(profile.trim(), key);
    if (description?.trim()) await saveProfileDescription(profile.trim(), description);
    await logSettingsChange([`Hermes key for ${profile.trim()}`]);
    return getHermesPublic();
  }, true);
}

/** The routing label shown for a profile when Hermes reports no description. Empty clears it. */
export async function saveProfileDescriptionAction(profile: string, description: string): Promise<Result<HermesPublic>> {
  await assertOwnerOrDevBypass();
  return run(async () => {
    await saveProfileDescription(profile.trim(), description);
    await logSettingsChange([`Description for Hermes profile ${profile.trim()}`]);
    return getHermesPublic();
  }, true);
}

export async function removeProfileKeyAction(profile: string): Promise<Result<HermesPublic>> {
  await assertOwnerOrDevBypass();
  return run(async () => {
    await removeProfileKey(profile);
    await logSettingsChange([`Hermes key for ${profile} removed`]);
    return getHermesPublic();
  }, true);
}

/* ---------------- Runs (project / task pages) ---------------- */

export async function dispatchAgentAction(input: {
  projectId: number;
  taskId?: number | null;
  work?: string | null;
  /** Omit to use the task's assigned agent. */
  profile?: string | null;
  skill?: string | null;
}): Promise<Result<{ run: RunView; message: string }>> {
  await assertOwnerOrDevBypass();
  return run(async () => {
    const r = await dispatchAgent(input, { actor: "user" });
    revalidatePath(`/projects/${input.projectId}`);
    return { run: runView(r.run, r.task.title), message: r.message };
  });
}

export async function stopAgentAction(id: number): Promise<Result<{ run: RunView; message: string }>> {
  await assertOwnerOrDevBypass();
  return run(async () => {
    const r = await stopAgent(id, { actor: "user" });
    return { run: runView(r.run), message: r.message };
  });
}

export async function listAgentsAction(): Promise<Result<Awaited<ReturnType<typeof listAgents>>>> {
  await assertOwnerOrDevBypass();
  return run(() => listAgents());
}

/* ---------------- Team and assignees ---------------- */

export async function addAgentToProjectAction(projectId: number, agent: string): Promise<Result<{ agent: string; message: string }>> {
  await assertOwnerOrDevBypass();
  return run(async () => {
    const r = await addAgentToProject(projectId, agent, { actor: "user" });
    revalidatePath(`/projects/${projectId}`);
    return { agent: r.agent, message: r.message };
  });
}

export async function removeAgentFromProjectAction(projectId: number, agent: string): Promise<Result<{ agent: string; message: string }>> {
  await assertOwnerOrDevBypass();
  return run(async () => {
    const r = await removeAgentFromProject(projectId, agent, { actor: "user" });
    revalidatePath(`/projects/${projectId}`);
    return { agent: r.agent, message: r.message };
  });
}

/** `agent: null` unassigns. Never dispatches. */
export async function assignAgentToTaskAction(taskId: number, agent: string | null): Promise<Result<{ agent: string | null; message: string }>> {
  await assertOwnerOrDevBypass();
  return run(async () => {
    const r = await assignAgentToTask(taskId, agent, { actor: "user" });
    if (r.task.projectId) revalidatePath(`/projects/${r.task.projectId}`);
    return { agent: r.agent, message: r.message };
  });
}
