/**
 * Signed session cookie for the single admin user. Uses Web Crypto so it works both in
 * the proxy (auth check on every request) and in server actions (login).
 *
 * Token format: "<expiresAtMs>.<hex HMAC-SHA256(secret, 'admin:' + expiresAtMs)>"
 * Changing SESSION_SECRET (or ADMIN_PASSWORD when SESSION_SECRET is unset) logs out every device.
 */
export const SESSION_COOKIE = "hub_session";
export const SESSION_DAYS = 60;

function secret(): string {
  return process.env.SESSION_SECRET || `pw:${process.env.ADMIN_PASSWORD ?? ""}`;
}

async function hmac(message: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret()), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
  ]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function createSessionToken(): Promise<{ token: string; expires: Date }> {
  const expires = Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000;
  return { token: `${expires}.${await hmac(`admin:${expires}`)}`, expires: new Date(expires) };
}

export async function verifySessionToken(token: string | undefined): Promise<boolean> {
  if (!token) return false;
  const [exp, sig] = token.split(".");
  if (!exp || !sig || Number(exp) < Date.now()) return false;
  return timingSafeEqual(sig, await hmac(`admin:${exp}`));
}

export function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Only allow redirects back into the hub (no protocol-relative or absolute URLs). */
export function safeNext(next: string | null | undefined): string {
  return next && next.startsWith("/") && !next.startsWith("//") ? next : "/";
}
