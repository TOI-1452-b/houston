"use server";
// Server actions for Settings › Connections and the connect dialogs (VITA-153).
// Secrets are write-only: client secrets and app passwords go in, only "set / not set" comes out.
import { assertOwnerOrDevBypass } from "@/server/auth/session";
import { revalidatePath } from "next/cache";
import { logSettingsChange } from "@/server/auth/keys";
import { saveAppClient } from "./client";
import {
  connectIcloud,
  connectProtonBridge,
  connectProtonCalendar,
  detectIcloud,
  detectProtonBridge,
  detectProtonCalendar,
  disconnectConnection,
  disconnectGuided,
  testSetup,
  type ConnectModule,
  type ConnectProvider,
} from "./index";

type Result<T = unknown> = { ok: true; data: T } | { ok: false; error: string };

async function run<T>(fn: () => Promise<T>, refresh = true): Promise<Result<T>> {
  try {
    const data = await fn();
    if (refresh) {
      revalidatePath("/", "layout"); // the settings modal can be open over any page
      revalidatePath("/calendar");
      revalidatePath("/mail", "layout");
      revalidatePath("/");
    }
    return { ok: true, data };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

const provider = (p: string): ConnectProvider => {
  if (p !== "google" && p !== "microsoft") throw new Error("Unknown provider.");
  return p;
};
const modules = (m: string[]): ConnectModule[] => m.filter((x): x is ConnectModule => x === "calendar" || x === "mail");

export async function saveAppClientAction(p: string, input: { clientId: string; clientSecret?: string; secretExpiresAt?: string | null }) {
  await assertOwnerOrDevBypass();
  return run(async () => {
    await saveAppClient(provider(p), input);
    await logSettingsChange([`${p} sign-in app`]);
    // Test right away so the user sees whether the pasted values work.
    return testSetup(provider(p));
  });
}

export async function testSetupAction(p: string) {
  await assertOwnerOrDevBypass();
  return run(() => testSetup(provider(p)), false);
}

export async function disconnectAction(connectionId: number, keepData: boolean) {
  await assertOwnerOrDevBypass();
  return run(() => disconnectConnection(connectionId, keepData));
}

export async function disconnectGuidedAction(input: { provider: "icloud" | "proton"; calendarAccountIds: number[]; mailAccountIds: number[] }, keepData: boolean) {
  await assertOwnerOrDevBypass();
  return run(() => disconnectGuided(input, keepData));
}

export async function detectIcloudAction(input: { email: string; mailAddress?: string; password: string; modules: string[] }) {
  await assertOwnerOrDevBypass();
  return run(() => detectIcloud({ ...input, modules: modules(input.modules) }), false);
}

export async function connectIcloudAction(input: { email: string; mailAddress?: string; password: string; modules: string[] }) {
  await assertOwnerOrDevBypass();
  return run(() => connectIcloud({ ...input, modules: modules(input.modules) }));
}

export async function detectProtonCalendarAction(url: string) {
  await assertOwnerOrDevBypass();
  return run(() => detectProtonCalendar(url), false);
}

export async function connectProtonCalendarAction(url: string, label?: string) {
  await assertOwnerOrDevBypass();
  return run(() => connectProtonCalendar(url, label));
}

export async function detectProtonBridgeAction(input: { address: string; password: string }) {
  await assertOwnerOrDevBypass();
  return run(() => detectProtonBridge(input), false);
}

export async function connectProtonBridgeAction(input: { address: string; password: string }) {
  await assertOwnerOrDevBypass();
  return run(() => connectProtonBridge(input));
}
