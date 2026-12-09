# Connections: Google and Microsoft sign-in (VITA-153)

Every install registers its own sign-in app once with Google and Microsoft. After that, each account is
"Continue with Google / Microsoft" plus the provider's consent screen. Tokens stay on this server
(encrypted in `connections.tokens`); no relay is involved. The same steps are shown in
**Settings › Connections › Sign-in setup** with the install's real redirect URI.

Redirect URIs (replace the domain with the address you open the dashboard at; it must be https, except
`http://localhost`):

- Google: `https://<domain>/api/connect/google/callback`
- Microsoft: `https://<domain>/api/connect/microsoft/callback`

These are the only redirect URIs. Older versions used `/api/calendar/{google,microsoft}/callback` and
`/api/mail/oauth/{google,microsoft}/callback`; those routes are gone, so replace them with the two above.

## Google (about 10 minutes, free)

1. https://console.cloud.google.com/projectcreate: create a project, e.g. "Command Center".
2. Enable the **Google Calendar API** and the **Gmail API** (APIs & Services › Library).
3. Google Auth Platform (https://console.cloud.google.com/auth/overview) › Get started: app name, support email, audience **External**.
4. Data access › Add scopes: `openid`, `email`, `profile`, `.../auth/calendar.events`, `.../auth/calendar.readonly`, `.../auth/gmail.modify`, `.../auth/gmail.send`.
5. Audience › **Publish app** so the status is **In production**. In "Testing", refresh tokens expire after 7 days. You do not need to submit for verification for your own use; Google shows "Google hasn't verified this app" at sign-in: click **Advanced › Go to Command Center**. (Unverified apps are capped at 100 users, which is plenty for one owner.)
6. Clients › Create client › **Web application** › Authorized redirect URIs: the Google redirect URI above.
7. Paste client ID and client secret in Settings › Connections › Google sign-in › **Save and test**.

## Microsoft (about 10 minutes, free)

1. https://entra.microsoft.com › Applications › App registrations › **New registration** (any Microsoft account can create one; a personal account gets a free default directory).
2. Name "Command Center"; supported account types: **Accounts in any organizational directory and personal Microsoft accounts**; redirect URI: platform **Web**, the Microsoft redirect URI above.
3. API permissions › Add › Microsoft Graph › **Delegated**: `offline_access`, `User.Read`, `Calendars.ReadWrite`, `Mail.ReadWrite`, `Mail.Send` (plus `openid`, `email`, `profile`, which are there by default).
4. Certificates & secrets › New client secret. Copy the **Value** (not the Secret ID) and note the expiry date.
5. Paste the **Application (client) ID** (Overview page), the secret value and its expiry date in Settings › Connections › Microsoft sign-in › **Save and test**. You get a notification 30 days before the secret expires.

Work accounts: if the organisation only lets admins approve apps, the sign-in comes back with a clear
message; an admin grants consent under Enterprise applications › Command Center › Permissions.

## What happens behind the buttons

- `/api/connect/{provider}/start` creates `state` and a PKCE verifier (S256), keeps both in an encrypted
  httpOnly cookie for 10 minutes and redirects to the provider with offline access and only the scopes of
  active modules (Calendar and/or Mail widget on the dashboard). Google uses `include_granted_scopes` so
  "Allow mail" later only adds the new permission.
- `/api/connect/{provider}/callback` checks `state`, exchanges the code with the verifier, reads the account
  email, stores the connection and links a calendar account and/or mailbox (`connection_id`). Older
  accounts of the same login are adopted, so their history is kept.
- The worker (`connections.check`, every 6 h or right after a module saw an auth error) refreshes each
  token. A rejected refresh token marks the card, the calendar account and the mailbox **Needs reconnect**
  and sends a notification.
- Disconnect revokes the grant at Google (`oauth2.googleapis.com/revoke`). Microsoft has no revocation
  endpoint for apps; the tokens are deleted here and the dialog opens the page where you remove the app
  (account.live.com/consent/Manage or myapplications.microsoft.com).

iCloud (app-specific password for CalDAV + IMAP/SMTP) and Proton (calendar share link, Bridge for mail)
are guided dialogs in the same section; they check the login and show the calendars and folders found
before saving.
