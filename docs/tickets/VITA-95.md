# VITA-95 · Urgency scoring with Claude (prompt + weighted rules + threshold)

Milestone: 3 · News & urgent
Status: Backlog
Priority: High
Parent: none

**Repo:** `command-center` (`worker/`). Private project, not VITA.

## Goal

Every new item gets a score from 0 to 100 and a one-line reason, so the overview can show what needs Lenny today.

## How it works

1. Cheap pre-filter: match the active `urgency_rules` terms against title and summary.
2. Send items in batches (up to 20) to Claude Haiku with the base prompt, the rules with their weights, and the item list. Ask for JSON: `{id, score, matched_rule, reason, one_line_summary}`.
3. Final score = model score × weight of the matched rule, capped at 100.
4. Tier: `urgent` ≥ threshold (default 80), `important` ≥ 60, else `normal`.

Default base prompt (editable in Assistant): "I'm an IT project manager in M&A and build ventures on the side. Flag news as urgent if it needs action from me within 48 hours, affects software I run, or changes funding, regulation or deadlines for my projects. Ignore opinion pieces."

Default rules: My stack + security (×2.0), Deadlines for my ventures (×1.6), M&A and regulation (×1.3), Markets, high impact only (×1.0).

## Acceptance criteria

- [ ] Scores, reason, matched rule and model are stored in `item_scores`
- [ ] Invalid JSON from the model is retried once, then the item is marked `normal` with reason "not scored"
- [ ] Changing prompt, rules or threshold can re-score the last 24 h ("Test on last 24 h" in Assistant)
- [ ] Cost guard: max N items per day (env `SCORING_DAILY_LIMIT`), logged
