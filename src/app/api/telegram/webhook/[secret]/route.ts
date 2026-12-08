// Telegram webhook (VITA-137): POST /api/telegram/webhook/{secret} with the
// X-Telegram-Bot-Api-Secret-Token header. Must stay reachable without a login session.
import { handleUpdate, verifyWebhook, type TgUpdate } from "@/server/notify/telegram";

export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: Promise<{ secret: string }> }) {
  const { secret } = await params;
  if (!(await verifyWebhook(secret, req.headers.get("x-telegram-bot-api-secret-token")))) {
    return new Response("forbidden", { status: 403 });
  }
  let update: TgUpdate;
  try {
    update = (await req.json()) as TgUpdate;
  } catch {
    return new Response("bad request", { status: 400 });
  }
  try {
    await handleUpdate(update);
  } catch (e) {
    console.error("[telegram] webhook update failed", e);
  }
  // Always 200 so Telegram doesn't retry forever.
  return Response.json({ ok: true });
}
