// Connection test and per-agent availability (VITA-154, dispatch v2). No DB: callers pass URL and
// keys; tests pass a fake fetch. Hermes v1.0.4 has no agent-list endpoint, so availability is:
//   GET /health (gateway up, no auth) + per agent GET /v1/capabilities with that agent's own key
//   (default unprefixed, every other agent under /p/<name>/).
import { HermesError, featureOn, getCapabilities, getHealth, hermesRequest, type FetchLike, type HermesTarget } from "./hermes";

export type ConnectionTest = {
  at: string;
  reachable: boolean;
  health: string | null;
  /** The default agent's key. null = not checked (unreachable). */
  auth: "ok" | "rejected" | "no_key" | null;
  capabilitiesAvailable: boolean;
  platform: string | null;
  model: string | null;
  version: string | null;
  features: { name: string; on: boolean; value: string }[];
  /** Always null since dispatch v2 (Hermes has no roster); kept so saved tests still render. */
  roster: RosterEntry[] | null;
  rosterNote: string | null;
  /** Each named agent Houston holds a key for, checked on `/p/<name>/` with its own key. */
  profileChecks?: ProfileCheck[] | null;
  error: string | null;
};

/** Shape of results saved before dispatch v2 (roster era). Never produced any more. */
export type RosterEntry = { name: string; description: string | null; served: boolean | null; hasKey: boolean };

/* ---------------- Per-agent check ---------------- */

/** ok: answers with its own key · key_rejected: 401/403 · not_served: 404 · unreachable: timeout / network / other. */
export type ProfileCheckStatus = "ok" | "key_rejected" | "not_served" | "unreachable";
export type ProfileCheck = { name: string; status: ProfileCheckStatus; reason: string | null; description: string | null };

export const PROFILE_CHECK_REASON: Record<Exclude<ProfileCheckStatus, "ok">, string> = {
  key_rejected: "Agent not authorised (key doesn't match this agent)",
  not_served: "Agent unknown: is the Hermes gateway running with the right HERMES_HOME?",
  unreachable: "Hermes not reachable",
};

export const REGISTRY_NOTE =
  "Hermes has no endpoint that lists agents: the agents are \"default\" plus each one with a key in Settings › Hermes agents (or HERMES_KEY_<AGENT>), each checked with its own key.";

let PROBE_TIMEOUT_MS = 4000;
/** Tests shorten the per-agent check timeout. */
export function setProbeTimeout(ms: number) {
  PROBE_TIMEOUT_MS = ms;
}

function descriptionOf(raw: Record<string, unknown>): string | null {
  const nested = (k: string) => (raw[k] && typeof raw[k] === "object" ? (raw[k] as Record<string, unknown>).description : undefined);
  const d = [raw.description, nested("profile"), nested("agent")].find((x) => typeof x === "string" && x.trim());
  return typeof d === "string" ? d.trim().slice(0, 300) : null;
}

/**
 * Checks one agent with its own key: `GET …/v1/capabilities` ("default" unprefixed, others under
 * `/p/<name>/`), falling back to an authenticated `…/health` when the capabilities route is missing.
 * Never throws.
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
    // Sent with the agent's key, so a gateway that guards /health still verifies it.
    await hermesRequest(t, "GET", "/health");
    return { name: input.name, status: "ok", reason: null, description: null };
  } catch (e) {
    return classify(e);
  }
}

/** All keyed named agents, in parallel, sorted by name ("default" is checked by the caller). */
export async function probeProfiles(baseUrl: string, profileKeys: Record<string, string>, f?: FetchLike): Promise<ProfileCheck[]> {
  const names = Object.keys(profileKeys)
    .filter((n) => n !== "default")
    .sort((a, b) => a.localeCompare(b));
  return Promise.all(names.map((name) => probeProfile({ baseUrl, name, key: profileKeys[name] }, f)));
}

/**
 * Availability of every registry agent: `GET /health` once, then each agent's own authenticated
 * capabilities check. Gateway down → every agent "unreachable" without further calls. Never throws.
 */
export async function probeAgents(
  input: { baseUrl: string; apiKey: string; profileKeys: Record<string, string> },
  f?: FetchLike,
): Promise<{ gateway: "up" | "down"; checks: ProfileCheck[] }> {
  const names = ["default", ...Object.keys(input.profileKeys).filter((n) => n !== "default").sort((a, b) => a.localeCompare(b))];
  try {
    await getHealth({ baseUrl: input.baseUrl, fetch: f, timeoutMs: PROBE_TIMEOUT_MS });
  } catch (e) {
    // A gateway without /health (404) or answering some other HTTP error is still up.
    if (!(e instanceof HermesError) || e.kind === "unreachable" || e.kind === "timeout")
      return {
        gateway: "down",
        checks: names.map((name) => ({ name, status: "unreachable" as const, reason: PROFILE_CHECK_REASON.unreachable, description: null })),
      };
  }
  const checks = await Promise.all(
    names.map((name) => {
      const key = name === "default" ? input.apiKey : input.profileKeys[name];
      if (!key) return Promise.resolve<ProfileCheck>({ name, status: "key_rejected", reason: "No key for this agent in Houston", description: null });
      return probeProfile({ baseUrl: input.baseUrl, name, key }, f);
    }),
  );
  return { gateway: "up", checks };
}

/**
 * GET /health (no auth), GET /v1/capabilities with the default key, then each named agent on its own
 * route with its own key. Every step degrades on 404 / timeouts instead of throwing.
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
    rosterNote: REGISTRY_NOTE,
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
    await probeKeyed();
    return out;
  }
  try {
    const caps = await getCapabilities(t);
    out.auth = "ok";
    out.capabilitiesAvailable = true;
    out.platform = caps.platform ?? null;
    out.model = caps.model ?? null;
    out.version = caps.version ?? null;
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
    } else if (e instanceof HermesError && e.kind === "not_found") {
      out.error = "This gateway has no /v1/capabilities route (older Hermes). Dispatch may still work.";
    } else {
      out.error = e instanceof Error ? e.message : String(e);
      return out;
    }
  }
  await probeKeyed();
  return out;
}
