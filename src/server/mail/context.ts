import { asc, eq } from "drizzle-orm";
import { db } from "@/db";
import { mailAccounts, mailBoxes, mailContactAddresses, mailContacts } from "@/db/schema/mail";
import { normalizeAddress } from "./addresses";
import { DEFAULT_SMART_BOXES, upgradedDefaultRules, type BoxDef, type RuleContext } from "./rules";
import { getMailSettings, type MailSettings } from "./settings";

/** Everything the engine needs to classify mail, loaded once per batch. */
export type EngineContext = RuleContext & {
  smartBoxes: BoxDef[];
  settings: MailSettings;
};

export async function ensureDefaultBoxes() {
  const existing = await db.select({ id: mailBoxes.id, key: mailBoxes.key, rules: mailBoxes.rules }).from(mailBoxes);
  // Untouched default boxes follow improved defaults (Focus without my own mail, stricter Receipts).
  // The worker's mail-boxes job re-sorts recent mail with the new rules.
  for (const b of existing) {
    const next = upgradedDefaultRules(b.key, b.rules ?? []);
    if (next) await db.update(mailBoxes).set({ rules: next, updatedAt: new Date() }).where(eq(mailBoxes.id, b.id));
  }
  const have = new Set(existing.map((b) => b.key));
  const missing = DEFAULT_SMART_BOXES.filter((b) => !have.has(b.key));
  if (!missing.length) return;
  const base = existing.length;
  await db
    .insert(mailBoxes)
    .values(missing.map((b, i) => ({ kind: "smart" as const, key: b.key, name: b.name, icon: b.icon, alsoShow: b.alsoShow, rules: b.rules, position: base + i })))
    .onConflictDoNothing();
}

export async function loadContext(): Promise<EngineContext> {
  await ensureDefaultBoxes();
  const [accounts, vipRows, boxes, settings] = await Promise.all([
    db.select({ id: mailAccounts.id, address: mailAccounts.address, aliases: mailAccounts.aliases, label: mailAccounts.label }).from(mailAccounts),
    db
      .select({ address: mailContactAddresses.address })
      .from(mailContactAddresses)
      .innerJoin(mailContacts, eq(mailContacts.id, mailContactAddresses.contactId))
      .where(eq(mailContacts.vip, true)),
    db.select().from(mailBoxes).where(eq(mailBoxes.kind, "smart")).orderBy(asc(mailBoxes.position), asc(mailBoxes.id)),
    getMailSettings(),
  ]);
  const myAddresses = new Set<string>();
  const accountNames = new Map<number, string[]>();
  for (const a of accounts) {
    myAddresses.add(normalizeAddress(a.address));
    for (const x of a.aliases) myAddresses.add(normalizeAddress(x));
    accountNames.set(a.id, [a.label, a.address]);
  }
  return {
    myAddresses,
    vipAddresses: new Set(vipRows.map((r) => r.address)),
    accountNames,
    now: new Date(),
    smartBoxes: boxes.map((b) => ({ id: b.id, name: b.name, enabled: b.enabled, alsoShow: b.alsoShow, rules: b.rules })),
    settings,
  };
}
