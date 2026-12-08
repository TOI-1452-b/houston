"use client";
// Note lock: content is encrypted in the browser (PBKDF2 + AES-GCM). The server only sees the cipher.

const ITERATIONS = 310_000;
const b64 = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b instanceof Uint8Array ? b : new Uint8Array(b))));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export type LockKey = { key: CryptoKey; salt: Uint8Array };

export async function deriveKey(passphrase: string, salt: Uint8Array = crypto.getRandomValues(new Uint8Array(16))): Promise<LockKey> {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(passphrase), "PBKDF2", false, ["deriveKey"]);
  const key = await crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: salt as BufferSource, iterations: ITERATIONS, hash: "SHA-256" },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
  return { key, salt };
}

export async function seal(k: LockKey, data: unknown): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, k.key, new TextEncoder().encode(JSON.stringify(data)));
  return JSON.stringify({ v: 1, alg: "PBKDF2-SHA256/AES-GCM", it: ITERATIONS, salt: b64(k.salt), iv: b64(iv), ct: b64(ct) });
}

/** Throws if the passphrase is wrong. */
export async function unseal<T>(passphrase: string, cipher: string): Promise<{ data: T; key: LockKey }> {
  const p = JSON.parse(cipher) as { salt: string; iv: string; ct: string };
  const key = await deriveKey(passphrase, unb64(p.salt));
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(p.iv) as BufferSource }, key.key, unb64(p.ct) as BufferSource);
  return { data: JSON.parse(new TextDecoder().decode(plain)) as T, key };
}

/** Decrypts with a key already derived in this session (live updates of an unlocked note). */
export async function unsealWithKey<T>(k: LockKey, cipher: string): Promise<T> {
  const p = JSON.parse(cipher) as { iv: string; ct: string };
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(p.iv) as BufferSource }, k.key, unb64(p.ct) as BufferSource);
  return JSON.parse(new TextDecoder().decode(plain)) as T;
}
