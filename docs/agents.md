# Hermes agents in projects (VITA-154, dispatch v2)

Houston is the system of record for agent work; Hermes (Agent v1.0.4) runs it through its HTTP API.
Agents are assigned to projects and tasks the way people are, and **assigning a task starts the work**.

## Concepts

| What | Where it lives | Notes |
| -- | -- | -- |
| **Agent** | Static registry: `default` + every agent with a key (Settings › Hermes agents, or `HERMES_KEY_<AGENT>`) | Hermes v1.0.4 has no endpoint that lists agents (`/v1/profiles` doesn't exist; `/api/profiles` is the dashboard's session-auth route on :9119). |
| **Availability** | Asked live, never stored | `GET /health` once, then per agent an authenticated `GET …/v1/capabilities` with that agent's own key. `served`; `key_rejected` (401); `not_served` (404); `unreachable` (down/timeout); `no_key`; `missing` (on a team but no longer in the registry); `unknown` (Hermes off). |
| **Project team** | `project_agents` (project_id, profile, **role**) | **The gate.** Only team members can be assigned or dispatched in the project, for every caller (UI, MCP, worker). Any registry agent can join, even while Hermes is down. |
| **Project manager** | `project_agents.role = 'project_manager'` | At most one per project (partial unique index), must be on the team. Owner sets it. |
| **Task assignee** | `task_agent_assignees` (task_id → profile) | One agent per task, must be on the project's team. |
| **Run** | `agent_runs` | One dispatch: the audit trail (Hermes run id, agent, input, output, error, usage, `trigger`, `triggered_by`, project, task, timestamps). |
| **Agent MCP token** | `agent_mcp_tokens` (profile → sha256) | Caller identity: an agent calling Houston's MCP with its own token is scoped to its projects. |

## Routing

| Agent | Route | Key |
| -- | -- | -- |
| `default` | `/v1/runs`, `/v1/runs/{id}`, `…/stop`, `…/events`, `…/resolve-unknown`, `…/steer`, `…/approval`, `…/clarify` | the default `API_SERVER_KEY` |
| any other, e.g. `deeptech-outreach` | the same paths under `/p/<name>/` | **that agent's own** `API_SERVER_KEY` (another agent's key answers 401) |

## Assignment starts the work

- **Assign** (UI picker, `assign_agent_to_task`, or a PM agent): Houston saves the assignee and
  immediately `POST …/v1/runs` with body `{"input": …}` and a unique `Idempotency-Key`. The input is
  **only the ticket**: project name, task title and code, milestone, due date (user's time zone),
  description, checklist, links and the Houston ids (project, task, run). No instruction field: the
  agent's own skills in Hermes decide what to do.
- **Same assignee again**: nothing happens (no second run). The idempotency key includes the
  assignment time, so a double submit replays instead of starting twice.
- **Reassign**: the old agent's active run is stopped first (`POST …/stop`), then the new agent gets
  the ticket.
- **Unassign**: stops the active run.
- The task panel shows the latest run state next to the assignee; the optional instructions
  composer under **Agent work** still exists for an extra run with added instructions.

## Dispatch, status and errors

- `dispatch_agent` returns the run id within ~2 s and never polls (it's used from voice sessions).
  `replayed: true` means Hermes already had this run (same Idempotency-Key): no second run.
- Statuses: `queued | running | completed | failed | cancelled | interrupted | unknown` (plus
  Houston's own `stopping` / `waiting`). `unknown` (Hermes lost the run, e.g. gateway restart) is
  **not terminal**: the worker calls `POST …/runs/{id}/resolve-unknown` at once (with
  `admission_id` / `execution_generation` when the run GET exposes them, else an empty body) and
  the run settles `interrupted`. If Hermes can't resolve it within 15 minutes, Houston settles it
  `interrupted` itself. It is never shown as running forever.
- A run Hermes no longer knows (404 on the run GET) fails with a message instead of hanging.
- Error messages (UI, MCP, run error):
  - 401/403: **Agent not authorised (key doesn't match this agent)**
  - 404: **Agent unknown: is the Hermes gateway running with the right HERMES_HOME?**
  - Timeout / connection refused / 503: **Hermes not reachable**. The gateway restarts under s6, so
    the run is **queued** and the worker retries with backoff (5 s, 10 s, 20 s … capped at 5 min,
    honouring `Retry-After`) with the same Idempotency-Key. After 12 attempts (about 30 min) it
    fails visibly: status, task activity and a notification.
  - 429: queued until Hermes has a free run slot (same retry loop).
- Optional live progress: `GET /api/agents/runs/:id/events` proxies Hermes' SSE stream with the
  agent's key (dashboard only; dispatch and the worker never depend on it). `steerRun`,
  `answerApproval` and `answerClarify` are modelled in `src/server/agents/hermes.ts` but not wired
  to the UI yet.

## Completion (worker job `agents.runs`, every 20 s)

1. Retries queued dispatches whose backoff elapsed.
2. Refreshes every active run (`GET …/runs/{id}` on the agent's route), resolving `unknown`, and
   re-sends a pending stop when Hermes was restarting.
3. On a terminal state, once per run: stores output and usage, writes a task activity entry,
   **notifies the user** through the notification service (completed, failed, interrupted; a cancel
   is the user's own doing), and checks the result landed on the task. The agent should write it
   itself via MCP (`update_task`, checklist). **Fallback**: if the agent didn't touch the task
   during the run, Houston appends the final output to the task as an activity entry
   ("Result from agent X (run #N)").
4. **Stale threshold**: a run still going after N minutes notifies the user once and is **not**
   stopped. N = setting `hermes.staleMinutes`, else `HERMES_RUN_STALE_MINUTES`, else 60.

## Setup

### Houston environment

| Variable | Meaning |
| -- | -- |
| `HERMES_API_URL` | Base URL when Settings › Hermes agents has none. On Coolify: `http://hermes-agent-w0rfxb1gl2nypfwunw5owxop:8642` (container name on the shared network). The code default stays `http://127.0.0.1:8642`, because the Coolify name is deployment-specific. |
| `HERMES_KEY_DEFAULT` (alias `HERMES_API_KEY`) | The default agent's key when Settings has none. |
| `HERMES_KEY_<AGENT>` | An agent's key: name upper-cased, `-` and `.` → `_`. `HERMES_KEY_DEEPTECH_OUTREACH` → `deeptech-outreach`. Env-only agents appear in the registry, marked "from HERMES_KEY_*" in Settings. |
| `HERMES_RUN_STALE_MINUTES` | Stale threshold when Settings has none. |

Settings are the primary source; env only fills gaps. Keys are stored encrypted, never logged, never
returned by MCP (the MCP secret scrubber also covers `HERMES_KEY_*`). Hermes must also be switched on
in Settings › Hermes agents.

### Hermes side

- Each agent has its own key file: `/home/hermeswebui/.hermes/<name>-api-key.txt` (the default
  agent's is the gateway's `API_SERVER_KEY`). Copy each into Settings › Hermes agents › Profile keys,
  or into `HERMES_KEY_<AGENT>`.
- Two blockers that must be set on the Hermes container:
  1. `HERMES_HOME=/home/hermeswebui/.hermes`. Otherwise the gateway reads another home, doesn't know
     the profiles, and every `/p/<name>/` call answers 404 ("Agent unknown").
  2. `API_SERVER_HOST=0.0.0.0` with **no port mapping**: the API listens on the Docker network only
     (Houston reaches it by container name), never on the host.
- **Test connection** in Settings shows the health, the default key, and each agent's own check.

### Houston MCP for agents (caller identity)

Recommended: **one Houston MCP token per agent** (Settings › Hermes agents › Agent MCP tokens; shown
once, stored hashed). Put it into that agent's Hermes MCP server config instead of your own token.
Houston then knows which agent is calling:

- only the agent tool set is exposed (below), only inside projects whose team includes the agent;
- assigning, dispatching, stopping, creating tasks and milestones only where it is the project
  manager; a worker agent may update only tasks assigned to it;
- every write is recorded as that agent (activity "Agent X called …", runs `triggered_by:
  agent:X`, `mcp_calls` prefixed `[agent X]`).

The owner's token stays unscoped, but the team gate applies to every caller. A header-based identity
was rejected: anyone holding the owner token could claim to be any agent.

Agent tool set: `get_project`, `get_task`, `list_tasks` (project required), `get_project_agents`,
`list_project_agents`, `get_task_agent`, `list_agent_tasks`, `agent_status`, `update_task`,
`complete_task`, `move_task`, `add_checklist_item`, `toggle_checklist_item`, and for the PM also
`add_task`, `reopen_task`, `add_milestone`, `update_milestone`, `complete_milestone`,
`assign_agent_to_task`, `dispatch_agent`, `stop_agent`; plus `notify_me`. Not available: team and
role changes, deletes, mail, settings and every other module.

### Building the PM agent in Hermes

1. Create the profile (e.g. `pm-bot`), copy its key file into Settings › Hermes agents › Profile keys.
2. Create its Houston MCP token (Agent MCP tokens) and configure Houston as its MCP server with it.
3. Allowlist in Hermes (belt and braces; Houston enforces the same set): `get_project`, `get_task`,
   `list_tasks`, `get_project_agents`, `get_task_agent`, `list_agent_tasks`, `agent_status`,
   `add_task`, `update_task`, `move_task`, `complete_task`, `reopen_task`, `add_checklist_item`,
   `toggle_checklist_item`, `add_milestone`, `update_milestone`, `complete_milestone`,
   `assign_agent_to_task`, `dispatch_agent`, `stop_agent`, `notify_me`. Leave out `send_mail`,
   `delete_*` and the settings tools.
4. In Houston, put `pm-bot` and its workers on the project's team, then **Make PM** on `pm-bot` in
   the project's Agents panel (or `set_project_manager`).
5. The PM can now plan the project and assign tasks; each assignment starts the worker agent with
   the ticket. It reads results with `get_task_agent` and messages you with `notify_me`.

## MCP tools (module `projects`, file `src/mcp/tools/agents.ts`)

| Tool | Does |
| -- | -- |
| `list_agents` | The registry with live availability; `unavailable` carries the reason. |
| `get_project_agents(project)` | Team with roles, availability, active runs and open assigned tasks; the PM; the project's active runs; `can_add`. (`list_project_agents` is the older name.) |
| `get_task_agent(task)` | Assignee and the current or last run (status, output, error, trigger). |
| `list_agent_tasks(agent?, project?, include_done?)` | Tasks assigned to an agent with their latest run state. An agent token may omit `agent`. |
| `set_project_manager(project, agent \| null)` | Sets or clears the one PM (must be on the team). Owner only. |
| `add_agent_to_project` / `remove_agent_from_project` | Team membership (owner only; remove is destructive and drops the PM role). |
| `assign_agent_to_task(task, agent \| null)` | Assigns (starts the work), reassigns (stops the old run first) or unassigns (stops it). Team members only. |
| `dispatch_agent(project?, task?, task_id?, profile?, skill?)` | An extra run; team members only. Returns `run_id`, `status`, `replayed`. |
| `agent_status`, `stop_agent`, `schedule_agent` | Status (refreshes from Hermes), stop (settles `cancelled`), Hermes cron on the default agent (which must be on the team). |
| `get_task` / `get_project` (projects tools) | Also return the team with roles, `project_manager`, and on tasks `agent` plus `agent_run`. |

## Decisions (open points of the ticket)

- **Run timeout**: no auto-stop. A configurable stale threshold (default 60 min) notifies once.
- **Default `HERMES_API_URL`**: not hard-coded to the Coolify service name. Settings already holds
  `http://hermes-agent-w0rfxb1gl2nypfwunw5owxop:8642`; set `HERMES_API_URL` in the Coolify env as
  the fallback.
- **Caller identity**: per-agent MCP tokens (above).
- **Result fallback**: an activity entry on the task, not a description rewrite, so Houston never
  overwrites what the user or the agent wrote.
- **Removing an agent from the team** keeps its task assignments and runs; it just can't start new
  work in that project.

## Tests

`hermes.test.ts`, `profile-probe.test.ts` and `team-match.test.ts` always run (mock Hermes:
`fake-hermes.ts`). The database suites (`service.test.ts`, which also loads `team.db-cases.ts`)
need a throwaway database with the schema pushed:

```bash
AGENTS_TEST_DATABASE_URL=postgres://houston:houston@localhost:5433/houston_dispatch_test pnpm test
```
