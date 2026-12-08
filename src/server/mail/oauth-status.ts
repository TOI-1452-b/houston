// Whether the OAuth clients are configured (never returns the secret).
import { getOAuthClient, redirectUriFor } from "./connectors/oauth";

export async function oauthStatus() {
  const [g, m] = await Promise.all([getOAuthClient("google"), getOAuthClient("microsoft")]);
  return {
    google: { configured: !!g, clientId: g?.clientId ?? null, redirectUri: redirectUriFor("google") },
    microsoft: { configured: !!m, clientId: m?.clientId ?? null, tenant: m?.tenant ?? "common", redirectUri: redirectUriFor("microsoft") },
  };
}
