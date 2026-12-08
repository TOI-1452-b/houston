import { isNull } from "drizzle-orm";
import { db } from "../src/db";
import { mcpTokens } from "../src/db/schema";
import { randomToken, sha256 } from "../src/lib/crypto";

/** Same as rotateMcpToken in src/mcp/server.ts, without Next-only imports. */
export async function rotateMcpTokenPlain(): Promise<string> {
  const token = `cc_${randomToken(32)}`;
  await db.update(mcpTokens).set({ revokedAt: new Date() }).where(isNull(mcpTokens.revokedAt));
  await db.insert(mcpTokens).values({ tokenHash: sha256(token) });
  return token;
}
