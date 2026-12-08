# VITA-131 · MCP tools: Mail – read, search, reply and send from Claude, manage boxes

Milestone: 9 · Mail
Status: Backlog
Priority: Medium
Parent: VITA-103

**Repo:** `command-center` (`/mcp`). Private project, not VITA. Sub-issue of the MCP server.

## Examples from Claude Desktop

* "What's waiting on me in my mail?" · "Summarize my chat with Jonas" · "Reply to Lena that the advisors get folders 1–4, not the tax folder" · "Create a prompt box for everything about the holding"

## Tools

| Tool | Does |
| -- | -- |
| `get_mail_stats` | Unread per box and account, waiting on me, longest waiting |
| `list_mail` | Box, account, filters (unread, to me, attachments, VIP), sort, query (same syntax as search) |
| `get_mail` / `get_thread` | One mail / thread as clean text (quotes and signatures stripped), attachments metadata |
| `list_conversations` / `get_conversation` | Chat view data per person, with the ✦ summary |
| `draft_reply` | Creates a **draft** in the right thread and account; returns the text and a deep link |
| `send_mail` | Sends a new mail or a reply. **Always needs** `confirm: true`; without it returns a preview (from, to, subject, body). Undo window applies |
| `archive_mail` / `mark_read` / `move_mail` | Bulk-capable |
| `make_task_from_mail` | Task linked to the mail |
| `list_boxes` / `update_smart_box` / `create_prompt_box` / `test_prompt_box` | Manage smart and prompt boxes |
| `get_mail_settings` / `update_mail_settings` | Personal filter, sort, view, chat and sending options |

## Rules

- [ ] Claude never sends without an explicit `confirm: true` from the user's request; drafts are the default
- [ ] No credentials, no raw HTML, no remote images in responses
- [ ] Deep links in every response (`/mail/chat/{person}`, `/mail?thread=…`)
- [ ] Mails sent via MCP show "sent by Claude · MCP" in activity (not in the mail itself)

## Acceptance criteria

- [ ] "Draft a reply to Lena …" creates a draft visible in the dashboard and in Outlook's Drafts
- [ ] `send_mail` without confirm never sends
- [ ] Settings changed via MCP show up on the Mail settings page at once
