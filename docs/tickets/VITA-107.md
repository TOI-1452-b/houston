# VITA-107 · MCP guardrails: secrets denylist, confirm on delete, deep links

Milestone: 6 · Assistant & MCP
Status: Backlog
Priority: High
Parent: VITA-103

**Repo:** `command-center` (`/mcp`). Private project, not VITA. Do this before the other MCP sub-issues; they all build on it.

## Goal

Full MCP coverage is only safe with a few shared rules every tool follows.

## Acceptance criteria

- [ ] **Secrets denylist** in one place: Anthropic API key, SMTP password / Resend key, MCP token, `BETTER_AUTH_SECRET`, settings encryption key, database and RustFS credentials, password hashes, any future setting marked `secret`. No tool returns, sets, tests or logs them. Settings tools only show `{name, status: "set" | "not set"}`.
- [ ] A test calls every registered tool and fails if any response contains a secret value
- [ ] **Destructive tools** (`delete_*`, `rotate_*` is not offered at all) need `confirm: true`; without it they return a preview of what would be deleted
- [ ] **Deep links:** every response that names an object includes its dashboard URL (e.g. `/projects/12`, `/news?item=…`, `/reading?book=…&page=142`) so Claude can send Lenny straight there
- [ ] **Names or IDs:** every tool accepts an ID or a unique name; ambiguous names return the candidates instead of guessing
- [ ] Every write goes through the same service layer as the UI with actor `claude_mcp` and shows in activity
- [ ] Rate limit: 60 calls per minute; errors are short and say what to change
