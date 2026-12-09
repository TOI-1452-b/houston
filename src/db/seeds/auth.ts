// Auth & Setup seed (VITA-114): bootstrap account `admin` / `admin` and a fresh 30-minute setup window
// on every start while setup isn't done. Idempotent.
import { hashPassword } from "better-auth/crypto";
import { ensureBootstrap } from "@/server/auth/state";
import { appUrl } from "@/server/auth/url";
import type { SeedFn } from "./index";

export const seedAuth: SeedFn = async () => {
  const end = await ensureBootstrap(hashPassword);
  if (!end) return;
  const hhmm = end.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZoneName: "short" });
  console.log(`Setup open until ${hhmm}. Open ${appUrl()}/setup and sign in with admin / admin.`);
};
