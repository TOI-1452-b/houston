// Owned by milestone "9 · Mail". Background jobs for Mail.
// Jobs only run while the module is active (checked by worker/index.ts).
import { and, eq, inArray, ne } from "drizzle-orm";
import { db } from "../../src/db";
import { mailAccounts } from "../../src/db/schema/mail";
import { getSetting, setSetting } from "../../src/lib/settings";
import { connectorFor } from "../../src/server/mail/accounts";
import { aiAvailable, classifyNewMail } from "../../src/server/mail/ai";
import { recomputeRuleBoxes } from "../../src/server/mail/boxes";
import { createGraphSubscription, GraphConnector } from "../../src/server/mail/connectors/graph";
import { appUrl } from "../../src/server/mail/connectors/oauth";
import type { MailConnector } from "../../src/server/mail/connectors/types";
import { processOutbox } from "../../src/server/mail/outbox";
import { getMailSettings } from "../../src/server/mail/settings";
import { releaseQuotaParkedAccounts, syncAccount } from "../../src/server/mail/sync";
import type { Job } from "../types";

const FULL_SYNC_SECONDS = 120;
/** Earliest next sync per account (epoch ms). Imports continue next tick; rate-limit pauses wait. */
const nextSyncAt = new Map<number, number>();
const pushed = new Set<number>(); // accounts with new-mail pushes (IDLE / Graph) waiting
const syncing = new Set<number>();

async function syncOne(id: number) {
  if (syncing.has(id)) return;
  syncing.add(id);
  try {
    const r = await syncAccount(id);
    const now = Date.now();
    if ("pausedUntil" in r && r.pausedUntil) nextSyncAt.set(id, r.pausedUntil);
    else if ("more" in r && r.more) nextSyncAt.set(id, now); // import running: next tick (15 s)
    else nextSyncAt.set(id, now + FULL_SYNC_SECONDS * 1000);
    if ("added" in r && r.added) console.log(`[mail] account ${id}: +${r.added} ~${r.changed} -${r.removed}${r.more ? " (continuing)" : ""}`);
  } finally {
    syncing.delete(id);
  }
}

/** Sync: accounts with a push right away, imports every tick, everything else every 2 minutes. */
async function syncDue() {
  // Accounts an older build parked as "Reconnect" because of a Gmail rate limit sync again.
  const released = await releaseQuotaParkedAccounts();
  for (const id of released) {
    nextSyncAt.delete(id);
    console.log(`[mail] account ${id}: was parked as needs_auth by a rate limit, syncing again`);
  }
  const requested = await getSetting<number | null>("mail.sync.requested", null);
  if (requested) await setSetting("mail.sync.requested", null);
  const accounts = await db
    .select({ id: mailAccounts.id, method: mailAccounts.method })
    .from(mailAccounts)
    .where(and(eq(mailAccounts.isSample, false), ne(mailAccounts.status, "paused"), ne(mailAccounts.status, "needs_auth")));
  for (const a of accounts) {
    const due = Date.now() >= (nextSyncAt.get(a.id) ?? 0);
    const push = pushed.delete(a.id) || (!!requested && a.method === "graph");
    // syncAccount itself skips while a rate-limit pause (stored in sync_state) is pending.
    if (due || push) await syncOne(a.id);
  }
}

/* IMAP IDLE: one watcher per IMAP / Bridge account; new mail triggers a sync. */
const watchers = new Map<number, { stop: () => Promise<void>; connector: MailConnector }>();

async function ensureWatchers() {
  const accounts = await db
    .select({ id: mailAccounts.id })
    .from(mailAccounts)
    .where(and(eq(mailAccounts.isSample, false), inArray(mailAccounts.method, ["imap_password", "proton_bridge"]), eq(mailAccounts.status, "ok")));
  const want = new Set(accounts.map((a) => a.id));
  for (const [id, w] of watchers) {
    if (want.has(id)) continue;
    await w.stop().catch(() => {});
    await w.connector.close?.().catch(() => {});
    watchers.delete(id);
  }
  for (const id of want) {
    if (watchers.has(id)) continue;
    const connector = await connectorFor(id);
    if (!connector?.watch) continue;
    try {
      const stop = await connector.watch(() => {
        pushed.add(id);
        void syncOne(id).then(() => pushed.delete(id));
      });
      watchers.set(id, { stop, connector });
    } catch (e) {
      console.warn(`[mail] IDLE watch failed for account ${id}:`, e instanceof Error ? e.message : e);
      await connector.close?.().catch(() => {});
    }
  }
}

/* Microsoft Graph change notifications need a public https APP_URL; renew daily (they last 2 days). */
async function renewGraphSubscriptions() {
  const base = appUrl();
  if (!base.startsWith("https://")) return;
  const accounts = await db.select({ id: mailAccounts.id }).from(mailAccounts).where(and(eq(mailAccounts.method, "graph"), eq(mailAccounts.isSample, false), eq(mailAccounts.status, "ok")));
  for (const a of accounts) {
    const key = `mail.graph.subscribedAt.${a.id}`;
    const at = await getSetting<number | null>(key, null);
    if (at && Date.now() - at < 20 * 3600_000) continue;
    const c = await connectorFor(a.id);
    if (!(c instanceof GraphConnector)) continue;
    try {
      await createGraphSubscription(await c.accessToken(), `${base}/api/mail/graph/notify`);
      await setSetting(key, Date.now());
    } catch (e) {
      console.warn(`[mail] Graph subscription for account ${a.id} failed:`, e instanceof Error ? e.message : e);
    }
  }
}

export const mailJobs: Job[] = [
  // Every 15 s: cheap check; real syncs only when due (2 min) or pushed (IDLE / Graph).
  { name: "mail-sync", everySeconds: 15, run: syncDue },
  // Outbox: sends after the undo window, drafts, flags and moves to the providers.
  { name: "mail-outbox", everySeconds: 5, run: async () => void (await processOutbox(20)) },
  { name: "mail-idle", everySeconds: 60, run: ensureWatchers },
  // Time-based rules ("Waiting for reply" after 2 days) change without new mail.
  { name: "mail-boxes", everySeconds: 15 * 60, run: async () => void (await recomputeRuleBoxes(30)) },
  // Prompt boxes ✦: Haiku in batches, only when switched on and a key exists.
  {
    name: "mail-classify",
    everySeconds: 120,
    run: async () => {
      const s = await getMailSettings();
      if (!s.promptBoxesEnabled || !(await aiAvailable())) return;
      await classifyNewMail(200);
    },
  },
  { name: "mail-graph-subscriptions", everySeconds: 3600, run: renewGraphSubscriptions },
];
