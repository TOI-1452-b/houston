// Per-agent availability (no DB): each keyed agent is checked directly on /p/<name>/ with its own key.
// Hermes v1.0.4 has no agent-list endpoint, so this is the only availability path (dispatch v2).
import { describe, expect, it } from "vitest";
import { probeProfile, probeProfiles, runConnectionTest, PROFILE_CHECK_REASON } from "./connection";
import { fakeHermes } from "./fake-hermes";

const BASE = "http://hermes.test:8642";
const KEYS = {
  researcher: "researcher-key-00000000001",
  writer: "writer-key-000000000000001",
  "old-key": "stale-key-0000000000000001",
  ghost: "ghost-key-0000000000000001",
  slow: "slow-key-00000000000000001",
};

/** Gateway with multi-agent routing for researcher, writer, old-key and slow; no roster. */
const gateway = () =>
  fakeHermes({
    profileKeys: { researcher: KEYS.researcher, writer: KEYS.writer, "old-key": "the-real-key-000000000001", slow: KEYS.slow },
    servedProfiles: ["researcher", "writer", "old-key", "slow"],
    profileCapabilities: { researcher: { description: "Finds sources and cites them" } },
    hangProfiles: ["slow"],
  });

describe("probeProfile", () => {
  it("200 → ok, with the description from the capabilities answer", async () => {
    const h = gateway();
    const r = await probeProfile({ baseUrl: BASE, name: "researcher", key: KEYS.researcher }, h.fetch);
    expect(r).toEqual({ name: "researcher", status: "ok", reason: null, description: "Finds sources and cites them" });
    const call = h.calls.at(-1)!;
    expect(call).toMatchObject({ path: "/v1/capabilities", profile: "researcher", auth: `Bearer ${KEYS.researcher}` });
  });

  it("200 without a description → ok, description null", async () => {
    const r = await probeProfile({ baseUrl: BASE, name: "writer", key: KEYS.writer }, gateway().fetch);
    expect(r).toMatchObject({ status: "ok", description: null });
  });

  it("401 → key rejected", async () => {
    const r = await probeProfile({ baseUrl: BASE, name: "old-key", key: KEYS["old-key"] }, gateway().fetch);
    expect(r).toMatchObject({ status: "key_rejected", reason: PROFILE_CHECK_REASON.key_rejected });
  });

  it("404 on capabilities and health → not served", async () => {
    const h = gateway();
    const r = await probeProfile({ baseUrl: BASE, name: "ghost", key: KEYS.ghost }, h.fetch);
    expect(r).toMatchObject({ status: "not_served", reason: PROFILE_CHECK_REASON.not_served });
    expect(h.calls.map((c) => c.path)).toEqual(["/v1/capabilities", "/health"]);
  });

  it("falls back to /p/<name>/health when the capabilities route is missing", async () => {
    const h = fakeHermes({ profileKeys: { writer: KEYS.writer }, servedProfiles: ["writer"], missing: ["/v1/capabilities"] });
    const r = await probeProfile({ baseUrl: BASE, name: "writer", key: KEYS.writer }, h.fetch);
    expect(r).toMatchObject({ status: "ok" });
    expect(h.calls.at(-1)).toMatchObject({ path: "/health", profile: "writer", auth: `Bearer ${KEYS.writer}` });
  });

  it("timeout → could not reach it", async () => {
    const r = await probeProfile({ baseUrl: BASE, name: "slow", key: KEYS.slow }, gateway().fetch, 50);
    expect(r).toMatchObject({ status: "unreachable", reason: PROFILE_CHECK_REASON.unreachable });
  });

  it("network error → could not reach it", async () => {
    const r = await probeProfile({ baseUrl: BASE, name: "writer", key: KEYS.writer }, fakeHermes({ down: true }).fetch);
    expect(r.status).toBe("unreachable");
  });
});

describe("probeProfiles", () => {
  it("checks every keyed profile in parallel (never default), sorted by name", async () => {
    const h = gateway();
    const keys = { ...KEYS, default: "x" } as Record<string, string>;
    delete keys.slow;
    const r = await probeProfiles(BASE, keys, h.fetch);
    expect(r.map((x) => [x.name, x.status])).toEqual([
      ["ghost", "not_served"],
      ["old-key", "key_rejected"],
      ["researcher", "ok"],
      ["writer", "ok"],
    ]);
    expect(h.calls.some((c) => c.profile === "default")).toBe(false);
  });
});

describe("runConnectionTest", () => {
  it("reports the per-agent result next to the registry note", async () => {
    const h = gateway();
    const keys: Record<string, string> = { researcher: KEYS.researcher, "old-key": KEYS["old-key"], ghost: KEYS.ghost };
    const t = await runConnectionTest({ baseUrl: BASE, apiKey: h.key, profileKeys: keys }, h.fetch);
    expect(t.roster).toBeNull();
    expect(t.rosterNote).toMatch(/no endpoint that lists agents/);
    expect(t.profileChecks!.map((x) => [x.name, x.status])).toEqual([
      ["ghost", "not_served"],
      ["old-key", "key_rejected"],
      ["researcher", "ok"],
    ]);
    expect(JSON.stringify(t)).not.toContain(KEYS.researcher);
  });

  it("ignores a roster flag: still checks each agent, never calls /v1/profiles", async () => {
    const h = fakeHermes({ features: { profile_roster: true }, profileKeys: { writer: KEYS.writer } });
    const t = await runConnectionTest({ baseUrl: BASE, apiKey: h.key, profileKeys: { writer: KEYS.writer } }, h.fetch);
    expect(t.roster).toBeNull();
    expect(t.profileChecks).toEqual([{ name: "writer", status: "ok", reason: null, description: null }]);
    expect(h.calls.some((c) => c.path === "/v1/profiles")).toBe(false);
  });
});
