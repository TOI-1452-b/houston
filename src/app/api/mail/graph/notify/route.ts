// Microsoft Graph change notifications (VITA-127): answers the subscription validation
// handshake and nudges the worker (it polls `mail.sync.requested`) on new inbox mail.
import { timingSafeEqual } from "node:crypto";
import { setSetting } from "@/lib/settings";
import { graphClientState } from "@/server/mail/connectors/graph";

export const dynamic = "force-dynamic";

function validation(req: Request): Response | null {
  const token = new URL(req.url).searchParams.get("validationToken");
  if (token === null) return null;
  return new Response(token, {
    status: 200,
    headers: { "Content-Type": "text/plain; charset=utf-8", "X-Content-Type-Options": "nosniff" },
  });
}

function matches(a: unknown, expected: string): boolean {
  if (typeof a !== "string") return false;
  const x = Buffer.from(a);
  const y = Buffer.from(expected);
  return x.length === y.length && timingSafeEqual(x, y);
}

export async function POST(req: Request) {
  const v = validation(req);
  if (v) return v;
  const expected = await graphClientState(false);
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return new Response(null, { status: 400 });
  }
  const items = body && typeof body === "object" && "value" in body && Array.isArray(body.value) ? body.value : [];
  const ok =
    !!expected &&
    items.some((n: unknown) => !!n && typeof n === "object" && "clientState" in n && matches(n.clientState, expected));
  // Unknown clientState: acknowledge (so Graph doesn't retry) but don't act on it.
  if (ok) await setSetting("mail.sync.requested", Date.now());
  return new Response(null, { status: 202 });
}

export async function GET(req: Request) {
  return validation(req) ?? new Response(null, { status: 405 });
}
