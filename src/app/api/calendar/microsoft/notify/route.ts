// Microsoft Graph change notifications (VITA-121). Validation handshake + "sync this account now".
import { NextResponse, type NextRequest } from "next/server";
import { handleGraphNotification } from "@/server/calendar/sync";

export async function POST(req: NextRequest) {
  const token = req.nextUrl.searchParams.get("validationToken");
  if (token) return new NextResponse(token, { status: 200, headers: { "Content-Type": "text/plain" } });
  try {
    const body = (await req.json()) as { value?: { subscriptionId: string; clientState?: string }[] };
    for (const n of body.value ?? []) await handleGraphNotification(n.subscriptionId, n.clientState);
  } catch {}
  // Graph expects 202 within 3 s; sync runs in the background.
  return new NextResponse(null, { status: 202 });
}
