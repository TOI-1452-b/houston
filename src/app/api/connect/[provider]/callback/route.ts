// OAuth callback for "Continue with Google / Microsoft" (VITA-153). Register this exact URL in the
// app registration: {APP_URL}/api/connect/{google|microsoft}/callback.
import { NextResponse, type NextRequest } from "next/server";
import { appUrl } from "@/server/auth/url";
import { CONNECT_COOKIE, CONNECT_COOKIE_PATH, ConnectError, finishConnect, isConnectProvider, safeReturnTo, withQuery } from "@/server/connections";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest, ctx: { params: Promise<{ provider: string }> }) {
  const { provider } = await ctx.params;
  if (!isConnectProvider(provider)) return new Response("Unknown provider", { status: 404 });
  let to: string;
  try {
    const r = await finishConnect(provider, req.nextUrl.searchParams, req.cookies.get(CONNECT_COOKIE)?.value);
    to = withQuery(r.returnTo, { connected: provider, connection: String(r.connectionId) });
  } catch (e) {
    const returnTo = safeReturnTo((e as { returnTo?: string }).returnTo);
    if (!(e instanceof ConnectError)) console.error("[connect] callback failed", e);
    const msg = e instanceof ConnectError ? e.message : "Connecting failed. Check the server log.";
    to = withQuery(returnTo, { connectError: msg });
  }
  const res = NextResponse.redirect(`${appUrl()}${to}`);
  res.cookies.set(CONNECT_COOKIE, "", { path: CONNECT_COOKIE_PATH, maxAge: 0 });
  return res;
}
