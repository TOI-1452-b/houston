import { SEARCH_PROVIDERS } from "@/lib/search/registry";
import { getActiveModules } from "@/server/dashboard";

export const dynamic = "force-dynamic";

/** ⌘K search across active modules. */
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams.get("q")?.trim() ?? "";
  if (q.length < 2) return Response.json({ results: [] });
  const active = await getActiveModules();
  const settled = await Promise.allSettled(
    SEARCH_PROVIDERS.filter((p) => active.has(p.module)).map((p) => p.search(q)),
  );
  const results = settled.flatMap((s) => (s.status === "fulfilled" ? s.value.slice(0, 5) : []));
  return Response.json({ results });
}
