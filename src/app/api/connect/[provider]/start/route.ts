// "Continue with Google / Microsoft" (VITA-153). Query: ?connection=<id> (reconnect / more permissions),
// ?modules=calendar,mail, ?returnTo=/path. PKCE verifier + state travel in an encrypted httpOnly cookie.
import { NextResponse, type NextRequest } from "next/server";
import { appUrl } from "@/server/auth/url";
import { CONNECT_COOKIE, CONNECT_COOKIE_PATH, ConnectError, isConnectProvider, safeReturnTo, startConnect, withQuery, type ConnectModule } from "@/server/connections";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest, ctx: { params: Promise<{ provider: string }> }) {
  const { provider } = await ctx.params;
  if (!isConnectProvider(provider)) return new Response("Unknown provider", { status: 404 });
  const q = req.nextUrl.searchParams;
  const returnTo = safeReturnTo(q.get("returnTo"));
  const modules = (q.get("modules") ?? "").split(",").filter((m): m is ConnectModule => m === "calendar" || m === "mail");
  try {
    const { url, cookie } = await startConnect(provider, { connectionId: Number(q.get("connection")) || null, modules, returnTo });
    const res = NextResponse.redirect(url);
    res.cookies.set(CONNECT_COOKIE, cookie, {
      httpOnly: true,
      sameSite: "lax", // sent on the provider's top-level redirect back to the callback
      secure: appUrl().startsWith("https://"),
      path: CONNECT_COOKIE_PATH,
      maxAge: 600,
    });
    return res;
  } catch (e) {
    const msg = e instanceof ConnectError ? e.message : "Could not start the sign-in. Check the server log.";
    if (!(e instanceof ConnectError)) console.error("[connect] start failed", e);
    return NextResponse.redirect(`${appUrl()}${withQuery(returnTo, { connectError: msg })}`);
  }
}
