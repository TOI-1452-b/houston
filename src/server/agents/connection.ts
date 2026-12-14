// Connection test and roster ∩ live (VITA-154). No DB: callers pass URL and keys; tests pass a fake fetch.
import {
  HermesError,
  featureOn,
  getCapabilities,
  getGatewayStatus,
  getHealth,
  getProfiles,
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
  error: string | null;
};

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
    error: null,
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
      return out;
    }
    out.error = e instanceof Error ? e.message : String(e);
    return out;
  }
  const r = await rosterFor(t, features, input.profileKeys);
  out.roster = r.roster;
  out.rosterNote = r.note;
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
    return { roster: null, note: "This gateway doesn't report a profile roster (features.profile_roster is off)." };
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

