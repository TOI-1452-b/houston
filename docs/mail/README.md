# Mail: connecting accounts

Accounts are connected in *Settings → Mail → Connect mailbox*. OAuth client ids/secrets are
stored encrypted via settings (never in `.env`). `${APP_URL}` is the public URL of the web
service (Coolify sets it from `SERVICE_FQDN_WEB`).

## Gmail and Microsoft (Outlook.com / Microsoft 365) — one-click sign-in

Gmail (Gmail API) and Microsoft (Graph) connect through *Settings › Connections* with
**Continue with Google** / **Continue with Microsoft**. The same sign-in also connects the
calendar. Register your own Google and Microsoft app once per install; the redirect URIs are
`${APP_URL}/api/connect/google/callback` and `${APP_URL}/api/connect/microsoft/callback`.
Setup steps, scopes and permissions: [../connections.md](../connections.md).

## Gmail — app password (fallback, no Cloud project)

Needs 2-step verification on the Google account. Create an app password at
myaccount.google.com → Security → App passwords, then choose *Gmail (app password)* in the
dialog: IMAP `imap.gmail.com:993` (TLS), SMTP `smtp.gmail.com:465` (TLS), user = full address.
Gmail keeps the sent copy itself; "Archive" moves mail to *All Mail* (removes the Inbox label).

## iCloud — IMAP with an app-specific password

appleid.apple.com → *Sign-In and Security* → *App-Specific Passwords* → generate one (your
Apple ID password does not work). Choose *iCloud* in the dialog and enter the iCloud address
plus that password: IMAP `imap.mail.me.com:993` (TLS), SMTP `smtp.mail.me.com:587` (STARTTLS).
iCloud does not keep a copy of sent mail, so Houston appends it to *Sent Messages* itself.

## Proton — Proton Mail Bridge

Runs as the optional `proton-bridge` container (Compose profile `proton`), reachable only on
the internal Docker network. Step-by-step setup, upgrades and troubleshooting:
[proton-bridge.md](./proton-bridge.md).

## Other IMAP servers

*Other (IMAP)*: enter host/port/TLS for IMAP and SMTP. Port 993/465 = implicit TLS,
143/587 = STARTTLS (required for non-local hosts).

## IMAP connector behaviour (for the engine)

- `remoteId` = `${folderPath}:${uidValidity}:${uid}`. It **changes on every move**; `move()`
  returns `{ oldRemoteId: newRemoteId }` when the server reports COPYUID (UIDPLUS). The next
  `pullChanges` still reports the old id as `removed` and the new one as `added`, so treat
  `added` as upsert-by-remoteId and ignore removals of unknown ids.
- A UIDVALIDITY change reports every known id of that folder as removed and re-syncs it.
- Synced folders: inbox, sent, drafts, archive, spam, trash (special-use flags, else common
  names). Folders are created on demand for archive/drafts/sent/trash when missing (not on Gmail).

## Integration test against GreenMail

```sh
docker compose -f docker-compose.dev.yml --profile mailtest up -d greenmail
MAIL_IT=1 pnpm vitest run src/server/mail/connectors/imap.integration.test.ts
```

GreenMail (IMAP 3143, SMTP 3025, plain/STARTTLS) creates users on first login; login is the
full address with any password. Without `MAIL_IT=1` the test is skipped.
