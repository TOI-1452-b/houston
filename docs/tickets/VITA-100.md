# VITA-100 · PDF library: upload, storage, pin one book

Milestone: 5 · Reading
Status: Backlog
Priority: Medium
Parent: none

**Repo:** `command-center`. Private project, not VITA.

## Acceptance criteria

- [ ] "+ Upload PDF" pill button; files up to 200 MB are streamed into RustFS (see VITA-115), never into Postgres
- [ ] On upload: read page count and PDF metadata (title, author); let the user fix both
- [ ] Library card on the Reading page: title, rounded progress bar, %; finished books are dimmed
- [ ] Pin / unpin; only one pinned book at a time
- [ ] arXiv items from the feed can be saved to the library ("Save to Reading")
- [ ] Delete removes the file and its positions, sessions and highlights
