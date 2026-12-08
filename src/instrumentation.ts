// Runs once when the Next.js server starts (VITA-115): refuse well-known RustFS credentials and
// create the bucket on boot instead of on the first upload.
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { assertSafeCredentials, storage } = await import("@/lib/storage");
  // Throws in production with default credentials, so the server does not start.
  if (process.env.NODE_ENV === "production") assertSafeCredentials();
  try {
    await storage().ensureBucket();
  } catch (e) {
    // Storage may still be starting; uploads retry ensureBucket on first use.
    console.warn(`[storage] bucket check on boot failed: ${e instanceof Error ? e.message : String(e)}`);
  }
}
