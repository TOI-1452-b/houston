# VITA-104 · Assistant section (L2): urgency rules, sources, MCP settings

Milestone: 6 · Assistant & MCP
Status: Backlog
Priority: Medium
Parent: none

**Repo:** `command-center`. Private project, not VITA. **Design:** artboard "L2 · Assistant (AI & MCP)".

## Acceptance criteria

- [ ] Breadcrumb `Overview / Assistant`, "Connected · Claude Desktop" chip
- [ ] KPI cards: MCP calls today, Urgency threshold, Active rules, Items scored today
- [ ] Urgency engine card: base prompt (textarea), rules table (name, match terms, weight, on/off), "+ Add rule", threshold slider (50–100), model (Haiku / Sonnet), notify (push at 90+, daily digest, off)
- [ ] "Test on last 24 h" shows counts per tier before saving
- [ ] MCP card: endpoint, masked token with **Rotate** (old token stops working at once), list of tools as round chips, config snippet with **Copy config**
- [ ] Sources card: list with category and interval, "+ RSS" (url, category, interval; validates the feed before saving), pause/delete
