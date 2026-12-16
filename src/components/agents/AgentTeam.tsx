"use client";
// The project's agent team (VITA-154 teams), at the top of the project's Agents panel: one row per
// agent with its routing description, availability, active runs and open tasks; add with the picker,
// remove with a two-step button (no dialog, keyboard friendly, Esc cancels).
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Plus, X } from "lucide-react";
import { cn } from "@/lib/cn";
import { PillButton, Skeleton } from "@/components/ui/primitives";
import { SettingsLink } from "@/components/settings/SettingsLink";
import { addAgentToProjectAction, removeAgentFromProjectAction } from "@/server/agents/actions";
import type { TeamMember } from "@/server/agents/team";
import { AgentMark, AvailabilityLabel } from "./AgentMark";
import { AgentPicker } from "./AgentPicker";
import { useTeam } from "./useTeam";
import { ProjectManagerToggle } from "./ProjectManagerToggle";

export function AgentTeam({ projectId, headingId }: { projectId: number; headingId: string }) {
  const team = useTeam(projectId);
  const router = useRouter();
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const d = team.data;

  async function add(name: string | null) {
    if (!name) return;
    setBusy(true);
    const r = await addAgentToProjectAction(projectId, name);
    setBusy(false);
    setNote(r.ok ? { ok: true, text: r.data.message } : { ok: false, text: r.error });
    if (r.ok) {
      await team.reload();
      router.refresh();
    }
  }
  async function remove(name: string) {
    const r = await removeAgentFromProjectAction(projectId, name);
    setNote(r.ok ? { ok: true, text: r.data.message } : { ok: false, text: r.error });
    if (r.ok) {
      await team.reload();
      router.refresh();
    }
  }

  const canAdd = !!d && d.candidates.some((c) => c.availability === "served");
  const addButton = (
    <AgentPicker
      projectId={projectId}
      mode="add"
      label="Add agent to the team"
      onPick={(n) => void add(n)}
      align="right"
      triggerClassName="text-text hover:bg-chip focus-visible:outline-accent inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-line px-3 text-[12px] font-medium transition-colors duration-150 focus-visible:outline-2 disabled:opacity-50"
      renderTrigger={() => (
        <>
          <Plus size={13} aria-hidden />
          {busy ? "Adding…" : "Add agent"}
        </>
      )}
    />
  );

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <h3 id={headingId} className="text-muted m-0 text-[12px] font-medium">
          Team{d && d.members.length > 0 && <span className="num text-faint"> · {d.members.length}</span>}
        </h3>
        {d && d.members.length > 0 && addButton}
      </div>

      {!d && team.loading && (
        <div className="flex flex-col gap-2" aria-busy>
          <span className="sr-only">Loading the team…</span>
          <Skeleton className="h-14 rounded-xl" />
          <Skeleton className="h-14 rounded-xl" />
        </div>
      )}
      {!d && team.error && (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-[13px]">
          <span className="text-accent">{team.error}</span>
          <button type="button" onClick={() => void team.reload()} className="text-text cursor-pointer underline-offset-2 hover:underline">
            Try again
          </button>
        </div>
      )}

      {d && d.members.length === 0 && (
        <div className="border-line flex flex-col items-start gap-3 rounded-xl border border-dashed px-4 py-4">
          <p className="text-text m-0 text-[13px] leading-[1.5]">No agents on this project yet.</p>
          <p className="text-muted m-0 text-[13px] leading-[1.5]">
            Add the Hermes agents that should work here. Only team agents can take this project&apos;s tasks; assigning a task to one starts its work.
          </p>
          {d.directory.error ? (
            <p className="text-muted m-0 text-[13px]">
              {d.directory.error}{" "}
              <SettingsLink to="hermes" className="text-text underline-offset-2 hover:underline">
                Open Hermes settings
              </SettingsLink>
            </p>
          ) : canAdd ? (
            addButton
          ) : (
            <p className="text-muted m-0 text-[13px]">
              No agent can take work right now.{" "}
              <SettingsLink to="hermes" className="text-text underline-offset-2 hover:underline">
                Add profile keys in Settings › Hermes agents
              </SettingsLink>
            </p>
          )}
        </div>
      )}

      {d && d.members.length > 0 && (
        <>
          {d.directory.error && (
            <p className="text-muted m-0 text-[12px]">
              Availability unknown: {d.directory.error}{" "}
              <SettingsLink to="hermes" className="text-text underline-offset-2 hover:underline">
                Hermes settings
              </SettingsLink>
            </p>
          )}
          <ul className="border-line m-0 flex max-h-[320px] list-none flex-col overflow-y-auto overscroll-contain rounded-xl border p-0">
            {d.members.map((m) => (
              <MemberRow
                key={m.name}
                m={m}
                onRemove={() => remove(m.name)}
                pm={
                  <ProjectManagerToggle
                    projectId={projectId}
                    agent={m.name}
                    isPm={m.role === "project_manager"}
                    onDone={(r) => {
                      setNote(r);
                      if (r.ok) void team.reload();
                    }}
                  />
                }
              />
            ))}
          </ul>
        </>
      )}
      <p aria-live="polite" className={cn("m-0 text-[12px] empty:hidden", note?.ok ? "text-muted" : "text-accent")}>
        {note?.text}
      </p>
    </section>
  );
}

function MemberRow({ m, onRemove, pm }: { m: TeamMember; onRemove: () => Promise<void>; pm?: React.ReactNode }) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const counts = [
    m.activeRuns > 0 && `${m.activeRuns} ${m.activeRuns === 1 ? "run" : "runs"} active`,
    m.assignedTasks > 0 && `${m.assignedTasks} open ${m.assignedTasks === 1 ? "task" : "tasks"}`,
  ].filter(Boolean);

  return (
    <li className="border-line flex items-start gap-3 border-t px-3 py-3 first:border-t-0" data-agent-member={m.name}>
      <AgentMark name={m.name} size={28} dim={m.availability !== "served"} className="mt-0.5" />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex min-w-0 items-center gap-2">
          <span translate="no" className="text-text truncate text-[13px] font-medium">{m.name}</span>
          {m.activeRuns > 0 && (
            <span className="bg-chip text-text num shrink-0 rounded-full px-1.5 text-[11px] leading-5 font-semibold" title={counts[0] || undefined}>
              {m.activeRuns}
            </span>
          )}
        </div>
        <p className="text-muted m-0 line-clamp-2 text-[12px] leading-[1.45] break-words">
          {m.availability === "served" ? (m.description ?? "No description on Hermes.") : m.reason}
        </p>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
          <AvailabilityLabel availability={m.availability} reason={m.reason} />
          {counts.length > 0 && <span className="text-faint num text-[12px]">{counts.join(", ")}</span>}
          {pm}
        </div>
      </div>
      {confirming ? (
        <span
          className="flex shrink-0 items-center gap-1"
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              setConfirming(false);
            }
          }}
        >
          <PillButton
            autoFocus
            type="button"
            size="sm"
            variant="danger"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              await onRemove();
              setBusy(false);
              setConfirming(false);
            }}
          >
            {busy ? "Removing…" : "Remove"}
          </PillButton>
          <PillButton type="button" size="sm" variant="ghost" onClick={() => setConfirming(false)}>
            Keep
          </PillButton>
        </span>
      ) : (
        <button
          type="button"
          aria-label={`Remove ${m.name} from the team`}
          title="Remove from the team"
          onClick={() => setConfirming(true)}
          className="text-faint hover:text-text hover:bg-chip focus-visible:outline-accent inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-lg focus-visible:outline-2"
        >
          <X size={14} aria-hidden />
        </button>
      )}
    </li>
  );
}
