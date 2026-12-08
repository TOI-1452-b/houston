/**
 * Public base URL of the app. On Coolify this comes from the magic variable SERVICE_FQDN_WEB(_3000)
 * (or SERVICE_URL_WEB), which can be a bare domain or a comma-separated list; the first entry wins.
 */
export function appUrl(): string {
  const raw =
    process.env.BETTER_AUTH_URL ||
    process.env.APP_URL ||
    process.env.SERVICE_URL_WEB ||
    process.env.SERVICE_FQDN_WEB ||
    process.env.SERVICE_FQDN_WEB_3000 ||
    "http://localhost:3000";
  const first = raw.split(",")[0].trim();
  const withScheme = /^https?:\/\//.test(first) ? first : `https://${first}`;
  return withScheme.replace(/\/+$/, "");
}
