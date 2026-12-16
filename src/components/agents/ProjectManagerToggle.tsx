"use client";
// The one "Project manager" role on a project's agent team (dispatch v2). The PM agent can run the
// project through its own Houston MCP token, limited to this project's team.
import { useState } from "react";
import { Chip, PillButton } from "@/components/ui/primitives";
import { setProjectManagerAction } from "@/server/agents/actions";

export function ProjectManagerToggle({
  projectId,
  agent,
  isPm,
  onDone,
}: {
  projectId: number;
  agent: string;
  isPm: boolean;
  onDone: (r: { ok: boolean; text: string }) => void;
}) {
  const [busy, setBusy] = useState(false);
  async function set(next: string | null) {
    setBusy(true);
    const r = await setProjectManagerAction(projectId, next);
    setBusy(false);
    onDone(r.ok ? { ok: true, text: r.data.message } : { ok: false, text: r.error });
  }
  return isPm ? (
    <span className="inline-flex items-center gap-1" data-agent-pm={agent}>
      <Chip tone="accent">Project manager</Chip>
      <PillButton type="button" size="sm" variant="ghost" disabled={busy} onClick={() => void set(null)} aria-label={`Remove ${agent} as project manager`}>
        Unset
      </PillButton>
    </span>
  ) : (
    <PillButton type="button" size="sm" variant="ghost" disabled={busy} onClick={() => void set(agent)} aria-label={`Make ${agent} the project manager`}>
      {busy ? "Saving…" : "Make PM"}
    </PillButton>
  );
}
