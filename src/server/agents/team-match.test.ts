// Agent name matching for MCP / voice input (no DB, no Hermes).
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("@/db", () => ({ db: {} }));
import { agentName, matchAgent, type AgentOption } from "./team";

const opt = (name: string, availability: AgentOption["availability"] = "served"): AgentOption => ({
  name,
  description: null,
  isDefault: name === "default",
  availability,
  reason: availability === "served" ? null : "x",
});
const options = [opt("default"), opt("researcher"), opt("research-lead"), opt("pr-reviewer", "no_key")];

describe("matchAgent", () => {
  it("exact name wins, case-insensitive", () => {
    expect(matchAgent("Researcher", options).name).toBe("researcher");
  });
  it("a unique substring resolves", () => {
    expect(matchAgent("review", options).name).toBe("pr-reviewer");
  });
  it("ambiguous input names the candidates instead of guessing", () => {
    expect(() => matchAgent("resea", options)).toThrow(/researcher, research-lead/);
  });
  it("unknown input lists the known agents", () => {
    expect(() => matchAgent("nobody", options)).toThrow(/Known agents: default, researcher/);
  });
});

describe("agentName", () => {
  it("normalizes default and rejects junk", () => {
    expect(agentName(" DEFAULT ")).toBe("default");
    expect(agentName("researcher")).toBe("researcher");
    expect(() => agentName("")).toThrow(/Give the agent/);
    expect(() => agentName("../etc")).toThrow(/Invalid agent name/);
  });
});
