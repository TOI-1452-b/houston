// Starts the Gmail / Outlook OAuth flow (VITA-127): state in an httpOnly cookie, then
// redirect to the provider's consent screen. `?work=1` marks the account as work.
import { randomBytes } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { appUrl, authorizeUrl, getOAuthClient, redirectUriFor, type OAuthProvider } from "@/server/mail/connectors/oauth";

export const dynamic = "force-dynamic";

const OAUTH_STATE_COOKIE = "mail_oauth_state";

function isProvider(p: string): p is OAuthProvider {
  return p === "google" || p === "microsoft";
}

function settingsRedirect(query: string) {
  return NextResponse.redirect(`${appUrl()}/mail/settings?${query}#mailboxes`);
}

export async function GET(req: NextRequest, ctx: { params: Promise<{ provider: string }> }) {
  const { provider } = await ctx.params;
  if (!isProvider(provider)) return new Response("Unknown provider", { status: 404 });
  if (!(await getOAuthClient(provider))) {
    const name = provider === "google" ? "Google" : "Microsoft";
    return settingsRedirect(`error=${encodeURIComponent(`${name} OAuth client is not configured. Add the client id and secret first.`)}`);
  }
  const state = randomBytes(24).toString("base64url");
  const work = req.nextUrl.searchParams.get("work") === "1";
  const res = NextResponse.redirect(await authorizeUrl(provider, state, redirectUriFor(provider)));
  res.cookies.set(OAUTH_STATE_COOKIE, `${provider}.${state}.${work ? 1 : 0}`, {
    httpOnly: true,
    sameSite: "lax",
    secure: appUrl().startsWith("https://"),
    path: "/api/mail/oauth",
    maxAge: 600,
  });
  return res;
}
