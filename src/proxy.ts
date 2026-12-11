// Auth gate (VITA-93). Runs on the Node.js runtime before every page and API route.
// Pages get redirects, APIs get 401/403. Pages re-check in server code (requireOwner) as well.
import { NextResponse, type NextRequest } from "next/server";
import { getSessionCookie } from "better-auth/cookies";
import { allowsServerAction, decide, devBypass, isBootstrapBlockedAuthPath, isPublicPath } from "@/server/auth/rules";
import { getViewer } from "@/server/auth/session";
import { isSetupComplete } from "@/server/auth/state";

export async function proxy(req: NextRequest) {
  if (devBypass()) return NextResponse.next();
  const { pathname, search } = req.nextUrl;
  if (isBootstrapBlockedAuthPath(pathname) && getSessionCookie(req)) {
    const { viewer } = await getViewer(req.headers);
    if (viewer === "bootstrap") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const isAction = req.method === "POST" && req.headers.has("next-action");
  if (isAction && isPublicPath(pathname)) return actionDenied();
  if (isPublicPath(pathname) && pathname !== "/login") return NextResponse.next();

  // Optimistic fast path: without a session cookie there is nothing to look up.
  const hasCookie = !!getSessionCookie(req);
  const [{ viewer }, done] = await Promise.all([
    hasCookie ? getViewer(req.headers) : Promise.resolve({ viewer: "none" as const }),
    isSetupComplete(),
  ]);

  const d = decide(pathname, viewer, done, search);
  if (isAction && !allowsServerAction(pathname, d)) return actionDenied();
  if (d.action === "allow") return NextResponse.next();
  if (d.action === "redirect") return NextResponse.redirect(new URL(d.to, req.url));
  if (pathname.startsWith("/api/")) {
    const error = d.status === 401 ? "Not signed in" : d.status === 403 ? "Forbidden" : "Not found";
    return NextResponse.json({ error }, { status: d.status });
  }
  // Pages: /setup renders its own 404 (notFound()) once setup is done.
  if (d.status === 404) return NextResponse.next();
  return new NextResponse("Forbidden", { status: 403 });
}

function actionDenied() {
  return NextResponse.json({ error: "Not signed in" }, { status: 403 });
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:png|jpg|jpeg|svg|webp|ico|txt|xml|woff2?)$).*)"],
};
