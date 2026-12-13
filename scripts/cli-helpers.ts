import { and, eq, isNull } from "drizzle-orm";
import { hashPassword } from "better-auth/crypto";
import { db } from "../src/db";
import { account, mcpTokens, passkey, session, twoFactor, user } from "../src/db/schema";
import { randomToken, sha256 } from "../src/lib/crypto";
import { getOwner } from "../src/server/auth/state";

/** Same as rotateMcpToken in src/mcp/server.ts, without Next-only imports. */
export async function rotateMcpTokenPlain(): Promise<string> {
  const token = `cc_${randomToken(32)}`;
  await db.update(mcpTokens).set({ revokedAt: new Date() }).where(isNull(mcpTokens.revokedAt));
  await db.insert(mcpTokens).values({ tokenHash: sha256(token) });
  return token;
}

/**
 * Lost password and no email access (VITA-114): sets a new password for the owner, marks the email
 * verified, turns off two-factor and signs out every session. Optionally changes the email.
 * Also removes every passkey and revokes every MCP token (SEC-AUTH-3): this is the recovery path after a
 * takeover too, and either would otherwise keep a way in.
 */
export async function resetOwner(opts: { email?: string; password?: string }) {
  const owner = await getOwner();
  if (!owner) throw new Error("No owner account exists yet. Finish /setup first.");
  const password = opts.password ?? randomToken(12);
  if (password.length < 12 || password.length > 128) throw new Error("Password must be 12 to 128 characters.");
  const hash = await hashPassword(password);
  const email = opts.email?.trim().toLowerCase() || owner.email;
  await db.transaction(async (tx) => {
    await tx
      .update(user)
      .set({ email, emailVerified: true, twoFactorEnabled: false, updatedAt: new Date() })
      .where(eq(user.id, owner.id));
    const [cred] = await tx
      .select({ id: account.id })
      .from(account)
      .where(and(eq(account.userId, owner.id), eq(account.providerId, "credential")));
    if (cred) await tx.update(account).set({ password: hash, updatedAt: new Date() }).where(eq(account.id, cred.id));
    else
      await tx
        .insert(account)
        .values({ id: crypto.randomUUID(), accountId: owner.id, providerId: "credential", userId: owner.id, password: hash });
    await tx.delete(twoFactor).where(eq(twoFactor.userId, owner.id));
    await tx.delete(passkey).where(eq(passkey.userId, owner.id));
    await tx.delete(session).where(eq(session.userId, owner.id));
    await tx.update(mcpTokens).set({ revokedAt: new Date() }).where(isNull(mcpTokens.revokedAt));
  });
  return { email, password, generated: !opts.password };
}
