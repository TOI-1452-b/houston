// Connection test and roster ∩ live (VITA-154). No DB: callers pass URL and keys; tests pass a fake fetch.
import {
  HermesError,
  featureOn,
  getCapabilities,
  getGatewayStatus,
  getHealth,
  getProfiles,
  hermesRequest,
  type FetchLike,
  type HermesTarget,
  type RosterProfile,
} from "./hermes";

export type ConnectionTest = {
  at: string;
  reachable: boolean;
  health: string | null;
  /** null = not checked (unreachable or no capabilities route). */
  auth: "ok" | "rejected" | "no_key" | null;
  capabilitiesAvailable: boolean;
  platform: string | null;
  model: string | null;
  version: string | null;
  features: { name: string; on: boolean; value: string }[];
  roster: RosterEntry[] | null;
  rosterNote: string | null;
  /**
   * Without a roster: each profile Houston holds a key for, checked directly on `/p/<name>/`.
   * null = not checked (a roster exists, or no keys). Missing in tests saved before this field existed.
   */
  profileChecks?: ProfileCheck[] | null;
  error: string | null;
};

/* ---------------- Per-profile probe (no roster) ---------------- */

/** ok: it answers with its own key · key_rejected: 401/403 · not_served: 404 · unreachable: timeout / network / other. */
export type ProfileCheckStatus = "ok" | "key_rejected" | "not_served" | "unreachable";
export type ProfileCheck = { name: string; status: ProfileCheckStatus; reason: string | null; description: string | null };

export const PROFILE_CHECK_REASON: Record<Exclude<ProfileCheckStatus, "ok">, string> = {
  key_rejected: "Key rejected by Hermes",
  not_served: "Hermes doesn't serve this profile (multi-agent routing off, or the profile isn't set up)",
  unreachable: "Could not reach it",
};

let PROBE_TIMEOUT_MS = 4000;
/** Tests shorten the per-profile check timeout. */
export function setProbeTimeout(ms: number) {
  PROBE_TIMEOUT_MS = ms;
}

function descriptionOf(raw: Record<string, unknown>): string | null {
  const nested = (k: string) => (raw[k] && typeof raw[k] === "object" ? (raw[k] as Record<string, unknown>).description : undefined);
  const d = [raw.description, nested("profile"), nested("agent")].find((x) => typeof x === "string" && x.trim());
  return typeof d === "string" ? d.trim().slice(0, 300) : null;
}

/**
 * Checks one named profile with its own key: `GET /p/<name>/v1/capabilities`, falling back to
 * `/p/<name>/health` when the capabilities route is missing. Never throws.
 */
export async function probeProfile(
  input: { baseUrl: string; name: string; key: string },
  f?: FetchLike,
  timeoutMs?: number,
): Promise<ProfileCheck> {
  timeoutMs ??= PROBE_TIMEOUT_MS;
  const t: HermesTarget = { baseUrl: input.baseUrl, key: input.key, profile: input.name, fetch: f, timeoutMs };
  const fail = (status: Exclude<ProfileCheckStatus, "ok">): ProfileCheck => ({
    name: input.name,
    status,
    reason: PROFILE_CHECK_REASON[status],
    description: null,
  });
  const classify = (e: unknown) =>
    e instanceof HermesError && e.kind === "auth" ? fail("key_rejected") : e instanceof HermesError && e.kind === "not_found" ? fail("not_served") : fail("unreachable");
  try {
    const caps = await getCapabilities(t);
    return { name: input.name, status: "ok", reason: null, description: descriptionOf(caps.raw) };
  } catch (e) {
    if (!(e instanceof HermesError && e.kind === "not_found")) return classify(e);
  }
  try {
    // Sent with the profile's key, so a gateway that guards /health still verifies it.
    await hermesRequest(t, "GET", "/health");
    return { name: input.name, status: "ok", reason: null, description: null };
  } catch (e) {
    return classify(e);
  }
}

/** All keyed profiles, in parallel, sorted by name. "default" is never probed (it is always a target). */
export async function probeProfiles(baseUrl: string, profileKeys: Record<string, string>, f?: FetchLike): Promise<ProfileCheck[]> {
  const names = Object.keys(profileKeys)
    .filter((n) => n !== "default")
    .sort((a, b) => a.localeCompare(b));
  return Promise.all(names.map((name) => probeProfile({ baseUrl, name, key: profileKeys[name] }, f)));
}

/**
 * GET /health (no auth) then GET /v1/capabilities (bearer); with `features.profile_roster` also the
 * roster and which profiles are served. Every step degrades on 404 / timeouts instead of throwing.
 */
export async function runConnectionTest(
  input: { baseUrl: string; apiKey: string; profileKeys: Record<string, string> },
  f?: FetchLike,
): Promise<ConnectionTest> {
  const t: HermesTarget = { baseUrl: input.baseUrl, key: input.apiKey || undefined, fetch: f, timeoutMs: 5000 };
  const out: ConnectionTest = {
    at: new Date().toISOString(),
    reachable: false,
    health: null,
    auth: null,
    capabilitiesAvailable: false,
    platform: null,
    model: null,
    version: null,
    features: [],
    roster: null,
    rosterNote: null,
    profileChecks: null,
    error: null,
  };
  const probeKeyed = async () => {
    if (Object.keys(input.profileKeys).some((n) => n !== "default")) out.profileChecks = await probeProfiles(input.baseUrl, input.profileKeys, f);
  };
  try {
    out.health = (await getHealth(t)).status;
    out.reachable = true;
  } catch (e) {
    if (e instanceof HermesError && e.kind === "not_found") {
      // An old gateway without /health still answers: reachable, carry on.
      out.reachable = true;
      out.health = "no /health route";
    } else if (e instanceof HermesError && e.kind !== "unreachable" && e.kind !== "timeout") {
      out.reachable = true;
      out.health = `HTTP ${e.status ?? "?"}`;
    } else {
      out.error = e instanceof Error ? e.message : String(e);
      return out;
    }
  }
  if (!input.apiKey) {
    out.auth = "no_key";
    return out;
  }
  let features: Record<string, unknown> = {};
  try {
    const caps = await getCapabilities(t);
    out.auth = "ok";
    out.capabilitiesAvailable = true;
    out.platform = caps.platform ?? null;
    out.model = caps.model ?? null;
    out.version = caps.version ?? null;
    features = caps.features;
    out.features = Object.entries(caps.features)
      .map(([name, v]) => ({
        name,
        on: featureOn(caps.features, name),
        value: typeof v === "boolean" ? (v ? "on" : "off") : typeof v === "object" ? JSON.stringify(v).slice(0, 80) : String(v),
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  } catch (e) {
    if (e instanceof HermesError && e.kind === "auth") {
      out.auth = "rejected";
      out.error = e.message;
      return out;
    }
    if (e instanceof HermesError && e.kind === "not_found") {
      out.error = "This gateway has no /v1/capabilities route (older Hermes). Dispatch may still work.";
      await probeKeyed();
      return out;
    }
    out.error = e instanceof Error ? e.message : String(e);
    return out;
  }
  const r = await rosterFor(t, features, input.profileKeys);
  out.roster = r.roster;
  out.rosterNote = r.note;
  if (!r.roster) await probeKeyed();
  return out;
}

export type RosterEntry = { name: string; description: string | null; served: boolean | null; hasKey: boolean };

/** Roster ∩ live. Without `features.profile_roster` only the default agent (and profiles with keys, unverified) are known. */
export async function rosterFor(
  t: HermesTarget,
  features: Record<string, unknown>,
  profileKeys: Record<string, string>,
): Promise<{ roster: RosterEntry[] | null; note: string | null }> {
  if (!featureOn(features, "profile_roster"))
    return {
      roster: null,
      note: "This gateway doesn't report a profile roster (features.profile_roster is off). Houston checks each profile you added a key for directly.",
    };
  let profiles: RosterProfile[];
  try {
    profiles = await getProfiles(t);
  } catch (e) {
    return { roster: null, note: `Profile roster unavailable: ${e instanceof Error ? e.message : String(e)}` };
  }
  let served: string[] | null = null;
  let parked: string[] = [];
  let note: string | null = null;
  try {
    const s = await getGatewayStatus(t);
    served = s.served;
    parked = s.parked;
    if (served === null) note = "The gateway status doesn't list served profiles; which agents are live is unverified.";
  } catch {
    note = "Couldn't read /api/status; which agents are live is unverified.";
  }
  const roster = profiles.map((p) => {
    const isParked = parked.includes(p.name);
    const isServed = isParked ? false : served === null ? null : p.isDefault || served.includes(p.name);
    return {
      name: p.name,
      description: p.description,
      served: isServed,
      hasKey: p.isDefault || !!profileKeys[p.name],
    };
  });
  return { roster, note };
}

