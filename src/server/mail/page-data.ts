// Data every mail page needs for the compose panel and time formatting.
import { getSetting } from "@/lib/settings";
import { listAccounts } from "./accounts";
import { getMailSettings } from "./settings";
import { UNDO_SECONDS } from "./compose";
import { aiAvailable } from "./ai";

export async function mailPageBase() {
  const [accounts, settings, tz, ai] = await Promise.all([listAccounts(), getMailSettings(), getSetting<string>("profile.timezone", "Europe/Berlin"), aiAvailable()]);
  const composeAccounts = accounts
    .filter((a) => a.status !== "paused")
    .map((a) => ({ id: a.id, label: a.label, address: a.address, color: a.color, signature: a.signature }));
  const mine = accounts.flatMap((a) => [a.address, ...a.aliases]);
  return {
    accounts,
    composeAccounts,
    settings,
    tz,
    mine,
    ai,
    undoSeconds: settings.sending.undoSend ? UNDO_SECONDS : 0,
  };
}
