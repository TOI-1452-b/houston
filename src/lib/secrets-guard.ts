// Production guard for infrastructure secrets (SEC-DEP-1, docs/security/deploy.md). Same idea as the
// RustFS guard (VITA-115, src/lib/storage.ts): the compose files carry public fallbacks so a plain
// `docker compose up` starts, but a production server must never run with them. Web
// (src/instrumentation.ts) and worker (worker/index.ts) refuse to start instead.

type Env = Record<string, string | undefined>;

/** Fallbacks published in this repo (compose files, .env.example, CI). Refused in production. */
const KNOWN_SECRETS = new Set([
  "dev-only-auth-secret-change-me-0000000000000000",
  "dev-only-encryption-key-change-me-00000000000000",
  "change-me",
  "ci-encryption-key",
  "ci-auth-secret-ci-auth-secret-ci-auth-secret",
  "better-auth-secret-12345678901234567890",
]);
const KNOWN_DB_PASSWORDS = new Set(["houston", "postgres", "password", "build", "admin", "root", "secret"]);
const MIN_SECRET = 32;
const MIN_DB_PASSWORD = 16;

const SECRET_HINT: Record<string, string> = {
  BETTER_AUTH_SECRET: "Coolify: SERVICE_BASE64_64_AUTH",
  ENCRYPTION_KEY: "Coolify: SERVICE_BASE64_64_ENCRYPTION",
};

function checkSecret(name: string, value: string | undefined): string | null {
  const hint = SECRET_HINT[name] ? ` (${SECRET_HINT[name]})` : "";
  if (!value) return `${name} is not set. Set it to a random value of at least ${MIN_SECRET} characters${hint}.`;
  if (KNOWN_SECRETS.has(value) || /dev-only|change-me/i.test(value))
    return `${name} is a well-known fallback value from this repository. Set it to a generated value${hint}.`;
  if (value.length < MIN_SECRET)
    return `${name} is too short (${value.length} characters, minimum ${MIN_SECRET}). Set it to a generated value${hint}.`;
  return null;
}

function checkDatabaseUrl(value: string | undefined): string | null {
  const hint = " (Coolify: SERVICE_USER_POSTGRES / SERVICE_PASSWORD_POSTGRES)";
  if (!value) return "DATABASE_URL is not set.";
  let password: string;
  try {
    password = decodeURIComponent(new URL(value).password);
  } catch {
    return "DATABASE_URL is not a valid URL.";
  }
  if (!password) return `DATABASE_URL has no password. Set a generated Postgres password${hint}.`;
  if (KNOWN_DB_PASSWORDS.has(password.toLowerCase()))
    return `DATABASE_URL uses a well-known Postgres password. Set a generated Postgres password${hint}.`;
  if (password.length < MIN_DB_PASSWORD)
    return `DATABASE_URL's Postgres password is too short (minimum ${MIN_DB_PASSWORD} characters). Set a generated password${hint}.`;
  return null;
}

/** The plain local `docker compose up` (docker-compose.override.yml) on this machine only. */
export function isLocalCompose(env: Env = process.env): boolean {
  if (env.HOUSTON_LOCAL_COMPOSE !== "true") return false;
  try {
    const host = new URL(env.APP_URL ?? "").hostname;
    return host === "localhost" || host === "127.0.0.1" || host === "[::1]";
  } catch {
    return false;
  }
}

/** Problems with the infrastructure secrets, one message per variable. Empty when everything is fine. */
export function secretProblems(opts: { auth: boolean }, env: Env = process.env): string[] {
  const out = [
    opts.auth ? checkSecret("BETTER_AUTH_SECRET", env.BETTER_AUTH_SECRET) : null,
    checkSecret("ENCRYPTION_KEY", env.ENCRYPTION_KEY),
    checkDatabaseUrl(env.DATABASE_URL),
  ];
  return out.filter((p): p is string => p !== null);
}

/**
 * Throws in production when a secret is missing, a published fallback or too weak. `auth: false` for
 * the worker, which has no BETTER_AUTH_SECRET. Skipped for local dev/tests (NODE_ENV ≠ production)
 * and for the local `docker compose up` on localhost (HOUSTON_LOCAL_COMPOSE, set by the override file).
 */
export function assertSafeSecrets(opts: { auth: boolean }, env: Env = process.env): void {
  if (env.NODE_ENV !== "production") return;
  if (isLocalCompose(env)) {
    console.warn("[secrets] local docker compose on localhost: well-known secrets allowed. Never use this on a server.");
    return;
  }
  const problems = secretProblems(opts, env);
  if (problems.length === 0) return;
  throw new Error(
    `Refusing to start in production with unsafe secrets:\n${problems.map((p) => `  - ${p}`).join("\n")}`,
  );
}
