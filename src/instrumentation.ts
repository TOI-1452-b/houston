// Runs once when the Next.js server starts (VITA-115, SEC-DEP-1): refuse well-known RustFS credentials
// and infrastructure secrets, and create the bucket on boot instead of on the first upload.
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { assertSafeCredentials, storage } = await import("@/lib/storage");
  const { assertSafeSecrets } = await import("@/lib/secrets-guard");
  // Both throw in production with default credentials or secrets. Exit instead of letting Next.js keep
  // listening with a broken instrumentation hook (it answers 500 forever), so the container stops.
  try {
    assertSafeSecrets({ auth: true });
    if (process.env.NODE_ENV === "production") assertSafeCredentials();
  } catch (e) {
    console.error(`[startup] ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  }
  try {
    await storage().ensureBucket();
  } catch (e) {
    // Storage may still be starting; uploads retry ensureBucket on first use.
    console.warn(`[storage] bucket check on boot failed: ${e instanceof Error ? e.message : String(e)}`);
  }
}
