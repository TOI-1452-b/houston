import { NextResponse, type NextRequest } from "next/server";
import { finishOAuth } from "@/server/calendar/accounts";

export async function GET(req: NextRequest) {
  try {
    await finishOAuth("microsoft", req.nextUrl.searchParams);
    return NextResponse.redirect(new URL("/calendar?connected=microsoft", req.nextUrl.origin));
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return NextResponse.redirect(new URL(`/calendar?connectError=${encodeURIComponent(msg)}`, req.nextUrl.origin));
  }
}
