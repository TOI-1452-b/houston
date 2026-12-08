# VITA-109 · MCP tools: urgency engine and sources (prompt, rules, threshold, RSS)

Milestone: 6 · Assistant & MCP
Status: Backlog
Priority: Medium
Parent: VITA-103

**Repo:** `command-center` (`/mcp`). Private project, not VITA. Covers the Urgency engine and Sources cards of the Assistant section.

## Tools

| Tool | UI counterpart |
| -- | -- |
| `get_urgency_settings` | Base prompt, threshold, model, notify mode |
| `update_urgency_settings` | Edit prompt, threshold slider (50–100), model (Haiku / Sonnet), notify mode |
| `list_urgency_rules` | Rules table |
| `add_urgency_rule` / `update_urgency_rule` / `delete_urgency_rule` | "+ Add rule", edit row, delete (needs `confirm`) |
| `toggle_urgency_rule` | On/off switch |
| `test_urgency_settings` | "Test on last 24 h": counts per tier with the proposed settings, without saving |
| `rescore_news` | Re-score the last 24 h with the saved settings |
| `list_sources` | Sources card |
| `add_source` | "+ RSS": url, category, interval; validates the feed first |
| `update_source` / `pause_source` / `delete_source` | Edit, pause, delete (needs `confirm`) |

## Acceptance criteria

- [ ] Example from Claude Desktop works: "Add a rule for anything about Coolify security, weight 2" → rule appears in the UI
- [ ] `test_urgency_settings` never changes stored scores
- [ ] Model choice is the only AI setting writable via MCP; the API key is not (guardrails)
