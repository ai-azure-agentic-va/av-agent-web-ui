// The pieces of keeping a sign-in alive that need no request: sealing the Entra
// refresh token for its cookie, finding it in MSAL's token cache, and deciding
// when an access token is due for renewal or a session is over.
import crypto from "crypto";

// Renew an access token this long before Entra's expiry, so a request that
// starts just before it never reaches the backend with a dead token.
export const RENEW_BEFORE_MS = 5 * 60_000;

function keyFor(secret: string): Buffer {
  return crypto
    .createHash("sha256")
    .update(`refresh-token\0${secret}`)
    .digest();
}

/**
 * Encrypts a refresh token for the browser cookie (AES-256-GCM, key from
 * AUTH_SECRET). The session cookie is only signed, so its contents are
 * readable; the refresh token outlives the access token, so it is sealed.
 */
export function sealRefreshToken(refreshToken: string, secret: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", keyFor(secret), iv);
  const body = Buffer.concat([
    cipher.update(refreshToken, "utf8"),
    cipher.final(),
  ]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64url");
}

/** The refresh token in a sealed cookie value, or null if it was altered or sealed with another secret. */
export function openRefreshToken(
  sealed: string,
  secret: string,
): string | null {
  try {
    const raw = Buffer.from(sealed, "base64url");
    if (raw.length <= 28) return null;
    const decipher = crypto.createDecipheriv(
      "aes-256-gcm",
      keyFor(secret),
      raw.subarray(0, 12),
    );
    decipher.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([
      decipher.update(raw.subarray(28)),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    return null;
  }
}

/**
 * The refresh token in a serialized MSAL token cache (`getTokenCache().serialize()`).
 * MSAL keeps it there and never returns it in an AuthenticationResult.
 */
export function refreshTokenFromCache(serializedCache: string): string | null {
  try {
    const cache = JSON.parse(serializedCache) as {
      RefreshToken?: Record<string, { secret?: unknown }>;
    };
    for (const entry of Object.values(cache.RefreshToken ?? {})) {
      if (typeof entry?.secret === "string" && entry.secret)
        return entry.secret;
    }
  } catch {
    // not a cache
  }
  return null;
}

/** Whether an access token expiring at `expiresAt` (ms) should be renewed now. */
export function needsRenewal(expiresAt: unknown, now: number): boolean {
  const at = Number(expiresAt);
  if (!expiresAt || !Number.isFinite(at)) return false;
  return now >= at - RENEW_BEFORE_MS;
}

/** Whether a session past its sign-in lifetime (`sessionExpiresAt`, ms) is over. */
export function sessionOver(sessionExpiresAt: unknown, now: number): boolean {
  const at = Number(sessionExpiresAt);
  if (!sessionExpiresAt || !Number.isFinite(at)) return false;
  return now >= at;
}
