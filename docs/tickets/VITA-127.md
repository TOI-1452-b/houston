# VITA-127 · Mail connectors: Gmail, Microsoft (Outlook / 365), iCloud (IMAP), Proton (Bridge container)

Milestone: 9 · Mail
Status: Backlog
Priority: High
Parent: none

**Repo:** `command-center`. Private project, not VITA. Each connector implements the engine interface (`listFolders`, `pullChanges`, `fetchBody`, `setFlags`, `move`, `send`, `capabilities`). Connect dialogs get the ⓘ setup guide pattern.

## Gmail

* Gmail API with OAuth (own Google Cloud client, same project as the calendar; publishing status "In production" so tokens don't expire after 7 days). Scope `gmail.modify` + `gmail.send`. These are restricted scopes: fine for your own client, the consent screen shows the "unverified app" warning once.
* Fallback option in the dialog: **IMAP/SMTP with a Google app password** (needs 2-step verification) for people who don't want a Cloud project
* Labels map to folders; archive = remove `INBOX`

## Microsoft ([Outlook.com](<http://Outlook.com>) and Microsoft 365)

* Microsoft Graph, delegated `Mail.ReadWrite`, `Mail.Send`, `offline_access`; same Entra app as the calendar
* Delta sync per folder, change notifications for near-live new mail

## Apple iCloud

* IMAP `imap.mail.me.com:993`, SMTP `smtp.mail.me.com:587`, Apple ID + **app-specific password** (same as calendar)

## Proton

* Proton Mail has no public API; the supported way is **Proton Mail Bridge** (paid plan), which provides a local IMAP/SMTP server
* Bridge runs as an **optional extra container** in `docker-compose.yml` (profile `proton`), only on the internal network, data on a volume; one-time login via the container terminal in Coolify (`login`, 2FA) – documented step by step with ⓘ
* Evaluate the official Bridge build vs. a maintained community image before choosing; pin the version
* The dashboard connects to Bridge via IMAP/SMTP with the Bridge-generated password

## Acceptance criteria

- [ ] All four can be connected, read, flagged, archived and send mail
- [ ] Wrong credentials give provider-specific hints ("Use an app-specific password", "Bridge is not logged in")
- [ ] Proton works without exposing Bridge outside the Docker network
