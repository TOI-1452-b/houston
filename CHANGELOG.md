# Changelog

All notable changes are listed here. Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), versions follow [SemVer](https://semver.org/).

## [Unreleased]

### Added

- Foundation: data model, design tokens, components, app shell, ⌘K palette, MCP server, worker.
- Authentication with Better Auth: one owner, verified email, password reset by mail, 30-day sessions, rate limiting, two-factor (TOTP) and passkeys.
- First-run setup wizard (`/setup`) with a 30-minute bootstrap login, SMTP presets (Resend, Gmail, Custom), email verification by link or code, basics, optional Anthropic key and a one-time MCP token.
- Settings: Profile, Email & API keys, Security (sessions, sign out everywhere).
- `cli reset-owner` for lost passwords without email access.
- Zero-env Coolify deploy, multi-arch image on GHCR for tagged releases.
- Contacts synced from the mail accounts (senders, people I wrote to, Google / Microsoft address books where the connection allows it) under Mail › Contacts. A contact can be assigned to projects; their mail then also shows in the project's Inbox (a reference, never a move) with an unread badge. MCP tools for all of it.
