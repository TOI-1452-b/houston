"use client";
// Settings › Hermes agents › Agent MCP tokens (dispatch v2 caller identity). One Houston MCP token
// per agent, put into that agent's Hermes MCP config instead of the owner's token. With it Houston
// knows who is calling: the agent only gets the agent tools, only in projects whose team it is on,
// and PM powers only where it is the project manager. Shown once; stored hashed.
import { useEffect, useState } from "react";
import { PillButton } from "@/components/ui/primitives";
import { ErrorNote } from "@/components/connections/Dialog";
import { SettingsBlock } from "@/components/settings/rows";
import { createAgentMcpTokenAction, listAgentMcpTokensAction, revokeAgentMcpTokenAction } from "@/server/agents/actions";

type Row = { agent: string; createdAt: string; lastUsedAt: string | null };

export function AgentMcpTokens({ agents }: { agents: string[] }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [shown, setShown] = useState<{ agent: string; token: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  async function reload() {
    const r = await listAgentMcpTokensAction();
    if (r.ok) setRows(r.data);
    else setError(r.error);
  }
  useEffect(() => {
    let alive = true;
    listAgentMcpTokensAction().then((r) => alive && (r.ok ? setRows(r.data) : setError(r.error)));
    return () => {
      alive = false;
    };
  }, []);

  async function create(agent: string) {
    setBusy(agent);
    const r = await createAgentMcpTokenAction(agent);
    setBusy(null);
    if (!r.ok) return setError(r.error);
    setShown(r.data);
    await reload();
  }
  async function revoke(agent: string) {
    setBusy(agent);
    const r = await revokeAgentMcpTokenAction(agent);
    setBusy(null);
    if (!r.ok) return setError(r.error);
    if (shown?.agent === agent) setShown(null);
    await reload();
  }

  const byAgent = new Map((rows ?? []).map((r) => [r.agent, r]));
  return (
    <SettingsBlock
      id="hermes-agent-tokens"
      title="Agent MCP tokens"
      description="Give each agent its own Houston MCP token (in that agent's Hermes MCP config) instead of yours. Houston then knows which agent is calling: it only gets the project tools, only in projects whose team it is on, and it can assign or start work only where it is the project manager."
    >
      <ul className="m-0 flex list-none flex-col p-0">
        {agents.map((a) => {
          const t = byAgent.get(a);
          return (
            <li key={a} className="border-line flex items-center gap-3 border-t py-2.5 first:border-t-0" data-agent-token={a}>
              <span translate="no" className="min-w-0 flex-1 truncate font-mono text-[13px]">
                {a}
              </span>
              <span className="text-muted text-[13px]">
                {t ? (t.lastUsedAt ? `Used ${new Date(t.lastUsedAt).toLocaleString()}` : "Not used yet") : "No token"}
              </span>
              <PillButton type="button" size="sm" disabled={busy === a} onClick={() => void create(a)}>
                {t ? "Replace" : "Create"}
              </PillButton>
              {t && (
                <PillButton type="button" size="sm" variant="ghost" disabled={busy === a} onClick={() => void revoke(a)}>
                  Revoke
                </PillButton>
              )}
            </li>
          );
        })}
      </ul>
      {shown && (
        <div role="status" className="border-line flex flex-col gap-1.5 rounded-xl border px-3 py-2.5">
          <span className="text-muted text-[13px]">
            Token for <span translate="no" className="font-mono">{shown.agent}</span>. Copy it now; it isn&apos;t shown again.
          </span>
          <code className="font-mono text-[12px] break-all select-all">{shown.token}</code>
        </div>
      )}
      {error && <ErrorNote>{error}</ErrorNote>}
    </SettingsBlock>
  );
}
