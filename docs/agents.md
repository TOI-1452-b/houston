# Hermes agents in projects (VITA-154)

Houston is the system of record for agent work. Hermes runs it (`POST /v1/runs`). Agents are Hermes
profiles, and Houston assigns them the way you'd assign people.

## Concepts

| What | Where it lives | Notes |
| -- | -- | -- |
| **Agent** | Hermes profile (`/v1/profiles`) | `default` is the gateway's default agent. |
| **Availability** | Asked live from Hermes, never stored | `served`: it can take work. Roster path: `no_key` (Houston has no key), `parked` (not served by the gateway), `unverified` (the gateway doesn't say). No-roster path: `key_rejected`, `not_served`, `unreachable` (see below). `missing`: on a team but Hermes no longer lists it. `unknown`: Hermes is off or couldn't be reached. |
| **Project team** | `project_agents` (project_id, profile) | Only agents that can take work right now can be added. Removing one keeps its task assignments and runs. |
| **Task assignee** | `task_agent_assignees` (task_id → profile) | One agent per task. Assigning an agent that isn't on the team adds it to the team. Only tasks in a project can have one. |
| **Run** | `agent_runs` | One dispatch. It shows status, output and stop on the task and in the project's Agents panel. |

**Assigning never starts work.** A run starts only on an explicit Start in the task panel or a
`dispatch_agent` call. This keeps assigning cheap and reversible: you can line up a team and
assignees first, then start them one by one.

## Which agents exist: roster or direct check

Hermes can report its profiles (`GET /v1/profiles`, plus `/api/status` for which ones are served),
but only when it advertises `features.profile_roster`. **As of December 2026 no Hermes release does
this** (the PR is unmerged: not in v1.0.4, main, canary or v2026.9.24). Houston therefore has two
paths:

- **No roster (today's normal case).** The agents are `default` plus every profile you added a key
  for in Settings › Hermes agents › Profile keys. Each one is checked live and in parallel with
  `GET /p/<name>/v1/capabilities`, falling back to `/p/<name>/health`. The check sends that
  profile's own key and times out after 4 s.
  - 200: available. Its description comes from the capabilities answer if Hermes gives one.
  - 401/403: `key_rejected`, "Key rejected by Hermes".
  - 404: `not_served`, "Hermes doesn't serve this profile (multi-agent routing off, or the profile isn't set up)".
  - Timeout or error: `unreachable`, "Could not reach it".
- **Roster (once Hermes ships it).** The roster is intersected with the served profiles and with the
  profiles Houston holds a key for. This path is unchanged.

Since there is no roster to supply descriptions, each profile key in Settings has an optional
**description**. It's the routing label that pickers and the roster show whenever Hermes doesn't
report one. **Test connection** shows the same per-profile result.

## UI

- **Project › Agents** (`?agents=1`): the team roster shows each agent's name, its routing
  description, availability (with the reason when it can't take work), active runs and open
  assigned tasks. **Add agent** opens a picker. Remove asks for confirmation inline. Below the
  roster is a composer that runs any agent once (it creates a task), followed by every run in the
  project.
- **Task panel › Agent** row: a picker that lists the project team first, then other available
  agents, then unavailable ones, disabled and with the reason. **Agent work** below it holds the
  instructions composer. Its primary button reads "Start ‹agent›", and ⌘/Ctrl+Enter also starts the
  run. The task's runs follow, with status, output and Stop.
- **Board card**: a small square mark shows the assigned agent. The mark is square so it doesn't
  look like a person's avatar.

## MCP tools (module `projects`, file `src/mcp/tools/agents.ts`)

| Tool | Does |
| -- | -- |
| `list_agents` | Agents you can dispatch to now, plus unavailable ones with the reason. |
| `list_project_agents(project)` | The team with availability, active runs and assigned open tasks. Also returns `can_add` and `unavailable`. |
| `add_agent_to_project(project, agent)` | Adds an agent to the team. Only available agents are accepted, and repeating the call changes nothing. |
| `remove_agent_from_project(project, agent)` | Removes an agent from the team. **Destructive**: without `confirm: true` it returns a preview. |
| `assign_agent_to_task(task, agent \| null)` | Sets or clears the task's agent. It does not dispatch. |
| `dispatch_agent(project?, task?, task_id?, profile?, skill?)` | Starts a run. With only `task_id` it runs the task's assigned agent on the task's title and description. `profile` overrides the agent, and `"default"` picks the default agent. The result's `agent_source` says where the agent came from. |
| `agent_status`, `stop_agent`, `schedule_agent` | Unchanged. |
| `get_task` / `get_project` (projects tools) | `get_task` returns `agent` (name, assignedAt, assignedBy) and `agent_team`. `get_project` returns `agent_team` and each board task's `agent`. |

Agent names match without regard to case, and a unique part of a name is enough ("research" finds
`researcher`). If a name is ambiguous, the tool lists the candidates instead of guessing. Every tool
returns a `link`: the task (`/projects/:id?task=:task`) or the project's Agents panel
(`/projects/:id?agents=1`). Results never contain keys.

### Voice flow example

1. "Put the researcher on the launch project" → `add_agent_to_project("Launch", "researcher")`
2. "Give TASK-12 to the researcher" → `assign_agent_to_task("TASK-12", "researcher")`
3. "Start it" → `dispatch_agent(task_id: "TASK-12")`. This returns at once. Don't poll
   `agent_status` during a voice turn, because the agent writes its result into the task.

## Tests

`src/server/agents/team-match.test.ts` always runs. The database suites (`service.test.ts`, which
also loads `team.db-cases.ts`) need a throwaway database with the schema pushed:

```bash
AGENTS_TEST_DATABASE_URL=postgres://houston:houston@localhost:5433/houston_agentassign_test pnpm test
```
