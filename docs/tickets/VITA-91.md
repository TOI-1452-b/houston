# VITA-91 · Design tokens and base components (dark, soft shapes)

Milestone: 1 · Foundation
Status: Backlog
Priority: High
Parent: none

**Repo:** `command-center`. Private project, not VITA. **Design:** canvas linked.

## Goal

A small component set so every screen looks like the canvas without one-off styles.

## Tokens

* Colors: ground `#0F0F0E`, card `#161615`, card border `#232321`, inner surface `#1E1E1C`, line `#262624`, text `#EDEBE6`, muted `#9B9890`, accent `#F08A6E` (urgent and at risk only), ok `#8DB8A9`
* Type: Inter 400/500 body, Inter Tight 300 for big numbers and headings, JetBrains Mono for labels, times and data. Labels are 11 px uppercase with letter spacing.
* Radius: card 24, KPI card 20, inner item 14–16, buttons and chips 999
* Spacing: page padding 40/64, gap between cards 16

## Components

- [ ] `Tile` (clickable card, the whole card is the link, hover lifts 2 px and lightens)
- [ ] `KpiCard` (label + big number, accent variant)
- [ ] `Card`, `Chip`, `PillButton`, `Segmented` (pill tabs, active filled)
- [ ] `ProgressBar` (6 px, round ends), `ProgressRing`, `SmoothLineChart` (curved lines with soft area), `MiniBars`, `Heatmap` (28 days)
- [ ] `Breadcrumb`, `ScoreBadge` (round, accent)
- [ ] Layout components for the behavior rules ticket: `AppShell` (fixed header, scrolling content), `SideNav` (stays visible, active section), `CardRow` (equal-height cards), `ScrollArea` (max height, thin scrollbar, fade edges)
- [ ] Fonts self-hosted (next/font), no layout shift

## Acceptance criteria

- [ ] A `/dev/components` page shows every component in all states
- [ ] Text meets 4.5:1 contrast on the card background
- [ ] No gradients, no emoji, no Japanese elements
