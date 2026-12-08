# VITA-113 · Settings page (own route): profile, email & keys, notifications, voice briefing, MCP, storage, security

Milestone: 1 · Foundation
Status: Backlog
Priority: High
Parent: none

**Repo:** `command-center`. Private project, not VITA. **Design:** artboard "L2 · Settings" plus the component "⌘K palette" and the gear button in the overview header (links attached).

## Goal

All settings on one page of their own at `/settings`. Easy to reach from anywhere: the ⌘K palette and the gear button in the header. Non-secret settings are also reachable via MCP (VITA-112), secrets are not (VITA-107).

## How you get there

- [ ] **⌘K palette:** typing "settings" (or any part, e.g. "sett", "notif", "keys") shows **Settings** as a page result (↵ opens `/settings`) and each section as its own result ("Settings / Notifications" → `/settings#notifications`). Matching letters are highlighted. ⌘↵ opens in a new tab.
- [ ] **Gear button:** a small round gear on the right of the header opens `/settings` with one click (no menu, no hover). Replaces the former profile menu.
- [ ] **Shortcut** ⌘, (Ctrl+, on Windows/Linux) opens Settings from any page.
- [ ] Deep links: `/settings#profile`, `#keys`, `#notifications`, `#voice`, `#mcp`, `#storage`, `#security`.

## Layout

* Header: breadcrumb `Overview / Settings`, "Unsaved changes" hint and **Save changes** pill (only enabled when something changed; leaving with unsaved changes asks first)
* Title "Settings", left a section nav that **always stays visible** (only the cards column scrolls; highlights the section in view; becomes a pill row on phone width, still visible), right the cards. See the layout & behavior rules ticket:

1. **Profile:** name (used in the greeting), email with "verified" chip (changing it needs re-verification by mail), time zone (default `Europe/Berlin`), language (English / Deutsch), date format, week start
2. **Email & API keys:** email delivery as a segmented control **Resend / Gmail / Custom SMTP** (same presets as setup, VITA-114), key masked to the last 4 characters, sender address, status chip, **Send test email**; **Anthropic API key** masked with status chip and **Test**
3. **Notifications** (VITA-117): WhatsApp number, **CallMeBot API key with the ⓘ button** (popover with 3 setup steps and the docs link), **Send test**, matrix notification type × Email / WhatsApp / Telegram / Off, morning digest time, quiet hours, "short content on WhatsApp" switch
4. **Voice briefing:** summary prompt, categories (only widgets on the dashboard, others greyed out), voice engine, voice, language, length, speed, model. Details in the Voice briefing ticket
5. **Claude & MCP:** endpoint, masked MCP token, **Rotate** (old token stops at once, new one shown once), **Copy config** for Claude Desktop, connection chip
6. **Storage:** used space in RustFS with rounded bar, number of books and papers, max upload size
7. **Security:** change password, enable two-factor (TOTP), add passkey (Better Auth plugins), active sessions with device and last seen, **Sign out** and **Sign out everywhere** (accent color)

## Rules

- [ ] Secrets are stored encrypted (AES-GCM, key from the Coolify magic variable) and never sent back to the browser in full; masked fields are write-only (typing replaces the value)
- [ ] Nothing on this page needs Coolify env vars (VITA-114). Infrastructure secrets (database, RustFS, auth secret) are not shown
- [ ] Every save writes one activity entry ("Settings changed: time zone") without secret values
- [ ] All non-secret fields are covered by the MCP Settings tools (VITA-112)

## Acceptance criteria

- [ ] "settings" in ⌘K finds the page and all 7 sections; ↵ opens them
- [ ] The gear button opens `/settings` with mouse, keyboard (Tab, Enter) and touch
- [ ] ⌘, opens Settings from every page
- [ ] Section nav jumps to and highlights the right card
- [ ] Matches the design: cards radius 24, pill buttons, segmented control, ⓘ popover
