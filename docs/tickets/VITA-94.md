# VITA-94 · Feed ingestion worker (RSS/Atom, dedup, schedule)

Milestone: 3 · News & urgent
Status: Backlog
Priority: High
Parent: none

**Repo:** `command-center` (`worker/`). Private project, not VITA.

## Goal

The worker pulls all active sources on their interval and stores new items once.

## Default sources (seed)

| Source | Category | Interval |
| -- | -- | -- |
| Hacker News | Tech | 15 min |
| Y Combinator blog | YC | 1 h |
| TechCrunch | Tech | 30 min |
| Reuters World | World | 15 min |
| Tagesschau | World | 30 min |
| arXiv [cs.CL](<http://cs.CL>) / [cs.IR](<http://cs.IR>) | Research | daily |

## Acceptance criteria

- [ ] Fetches RSS and Atom; per source interval from `sources`
- [ ] Dedup by guid, else by normalized URL, else by title hash; the same story from two sources is stored once with both sources linked
- [ ] Stores title, url, published at, category, short summary (feed text, no AI here)
- [ ] A failing source is retried with backoff and marked with its last error; others keep running
- [ ] Items older than 30 days are deleted unless they are linked to a task or a book
- [ ] Each new item is queued for scoring (next ticket)
