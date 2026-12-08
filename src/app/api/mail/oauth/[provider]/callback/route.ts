// OAuth callback (VITA-127): verify state, exchange the code, read the address from the
// provider and create (or reconnect) the mail account.
import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { createAccount } from "@/server/mail/accounts";
import { GmailConnector } from "@/server/mail/connectors/gmail";
import { GraphConnector } from "@/server/mail/connectors/graph";
import { appUrl, exchangeCode, redirectUriFor, type OAuthProvider } from "@/server/mail/connectors/oauth";
import { MailConnectError, type MailCredentials, type OAuthCredentials } from "@/server/mail/connectors/types";

export const dynamic = "force-dynamic";

const OAUTH_STATE_COOKIE = "mail_oauth_state";

function redirect(query: string) {
  const res = NextResponse.redirect(`${appUrl()}/mail/settings?${query}#mailboxes`);
  res.cookies.set(OAUTH_STATE_COOKIE, "", { path: "/api/mail/oauth", maxAge: 0 });
  return res;
}

const fail = (msg: string) => redirect(`error=${encodeURIComponent(msg)}`);

function sameString(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export async function GET(req: NextRequest, ctx: { params: Promise<{ provider: string }> }) {
  const { provider } = await ctx.params;
  if (provider !== "google" && provider !== "microsoft") return new Response("Unknown provider", { status: 404 });
  const p: OAuthProvider = provider;
  const q = req.nextUrl.searchParams;

  const providerError = q.get("error");
  if (providerError) return fail(q.get("error_description") || providerError);

  const [cookieProvider, cookieState, work] = (req.cookies.get(OAUTH_STATE_COOKIE)?.value ?? "").split(".");
  const state = q.get("state") ?? "";
  if (!cookieState || cookieProvider !== p || !sameString(cookieState, state)) {
    return fail("The sign-in expired or was started in another browser. Please try again.");
  }
  const code = q.get("code");
  if (!code) return fail("The provider returned no authorization code.");

  try {
    let creds: OAuthCredentials = await exchangeCode(p, code, redirectUriFor(p));
    const opts = {
      accountId: 0,
      address: "",
      onCredentials: async (c: MailCredentials) => {
        if (c.kind === "oauth") creds = c;
      },
    };
    const connector = p === "google" ? new GmailConnector(creds, opts) : new GraphConnector(creds, opts);
    const { address, aliases } = await connector.verify();
    const id = await createAccount({
      provider: p === "google" ? "gmail" : "microsoft",
      method: p === "google" ? "gmail_api" : "graph",
      address,
      aliases,
      credentials: creds,
      isWork: work === "1",
    });
    return redirect(`connected=${id}`);
  } catch (e) {
    if (e instanceof MailConnectError) return fail(`${e.message}. ${e.hint}`);
    console.error("[mail] OAuth callback failed", e);
    return fail("Connecting the mailbox failed. Check the server log.");
  }
}
