import { getOverviewNumbers } from "@/server/overview";

export const dynamic = "force-dynamic";

/** All overview numbers in one query round (VITA-105). Polled every 60 s by the overview. */
export async function GET() {
  const t0 = performance.now();
  const numbers = await getOverviewNumbers();
  return Response.json(numbers, {
    headers: { "Cache-Control": "no-store", "Server-Timing": `db;dur=${(performance.now() - t0).toFixed(1)}` },
  });
}
