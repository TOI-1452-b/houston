# VITA-116 · MCP: summarize a stored PDF from Claude Desktop

Milestone: 6 · Assistant & MCP
Status: Backlog
Priority: Medium
Parent: VITA-103

**Repo:** `command-center` (`/mcp`). Private project, not VITA.

## Goal

In Claude Desktop Lenny can ask "Summarize chapter 3 of the book I'm reading" or "What does the arXiv paper I saved yesterday say about labeling?" and get an answer from the file stored in RustFS.

## Tools

| Tool | Does |
| -- | -- |
| `list_files` | All stored PDFs: id, title, author, pages, size, `text_status`, pinned, added at |
| `get_file_outline` | Chapters with page ranges (from the PDF outline; else page-count blocks of 20) |
| `get_file_text` | Text of a page range with page markers, max 20 pages per call; replaces `get_page_text` from the Reading MCP ticket |
| `summarize_file` | `file` (id, name or "pinned"), `scope` (`whole`, `chapter`, `pages`), `length` (`short`, `medium`, `detailed`), optional `focus` ("only the method", "for an investor") |
| `get_summary_status` | Progress of a long-running summary |

## How `summarize_file` works

* **With an Anthropic key (set in Settings):** server-side map-reduce. Chunks of \~15 pages go to Claude Haiku in parallel (max 4 at a time), then one final pass with Sonnet. The result has page references, e.g. "(p. 142–145)".
* **Cache:** stored in RustFS under `books/{id}/summaries/{hash}.json`, where the hash covers scope, length, focus and the text hash. A repeat request is instant.
* **Long jobs:** if it takes longer than \~50 s, the tool returns a job id and progress; Claude polls `get_summary_status`.
* **Without an Anthropic key:** the tool returns the outline plus the first chunk and tells Claude to page through `get_file_text`, so Claude Desktop summarizes it itself. Nothing breaks, it just uses more of the chat context.
* Scanned PDFs (`no_text`) get a clear message instead of an empty summary.

## MCP resources

* Every file is also an MCP resource `cc://files/{id}` (metadata + outline), so it shows up in Claude Desktop's attach menu

## Acceptance criteria

- [ ] "Summarize the pinned book in 5 bullet points" works end to end from Claude Desktop
- [ ] Chapter summary of a 400-page book finishes in under 60 s with a key, second call comes from cache
- [ ] Each call is logged in `mcp_calls` with tokens used and cost estimate
- [ ] Secrets rules from the guardrails ticket apply; file contents are only sent to Anthropic when a key is set
