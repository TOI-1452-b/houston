# Security policy

## Reporting a vulnerability

Please **do not open a public issue**. Use GitHub's private vulnerability reporting instead:
*Security* tab of this repository → *Report a vulnerability*.

Include what you found, how to reproduce it and the version (image tag or commit). You'll get an answer within 7 days. Once a fix is released, the advisory is published and you're credited unless you prefer otherwise.

## Supported versions

Only the latest release gets security fixes. Upgrade by pulling the new version; migrations run on start (back up the Postgres volume first).

## Scope notes

- Command Center has exactly one account. The bootstrap login `admin` / `admin` exists only until setup is finished and only works for 30 minutes after a container start.
- Secrets entered in the app (SMTP password, API keys) are encrypted with AES-256-GCM using `ENCRYPTION_KEY` and are never returned by the MCP server.
- `/mcp` is protected by a bearer token stored as a SHA-256 hash; rotate it in Settings › Claude & MCP.
