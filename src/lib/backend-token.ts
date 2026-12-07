// Server code: msal-auth (imported below) is "server-only", so this module is too.
import { cookies } from "next/headers";
import {
  REFRESH_COOKIE,
  SESSION_COOKIE,
  SESSION_MAX_AGE,
  redeemRefreshToken,
  signSession,
  verifySession,
} from "@/lib/msal-auth";
import {
  needsRenewal,
  openRefreshToken,
  sealRefreshToken,
  sessionOver,
} from "@/lib/refresh-token";

/** Cookie options for the session and refresh cookies, lasting `maxAge` seconds. */
export function sessionCookieOptions(maxAge: number) {
  return {
    httpOnly: true,
    maxAge,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: "/",
  };
}

/**
 * The signed-in user's access token for the backend, renewed when it is about to
 * expire. Entra access tokens last about an hour; the sign-in lasts 24 hours
 * (`sessionExpiresAt`), so within it an expiring token is swapped for a new one
 * with the refresh token, and both cookies are rewritten.
 *
 * Null (the caller answers 401 "Session expired") when there is no session, the
 * sign-in is over, or the token can't be renewed and has already expired.
 */
export async function getBackendAccessToken(): Promise<string | null> {
  const store = await cookies();
  const raw = store.get(SESSION_COOKIE)?.value;
  const session = raw ? verifySession(raw) : null;
  if (!session?.accessToken) return null;

  const now = Date.now();
  if (sessionOver(session.sessionExpiresAt, now)) return null;
  if (!needsRenewal(session.expiresAt, now)) return session.accessToken;

  const stillValid = now < Number(session.expiresAt);
  const secret = process.env.AUTH_SECRET!;
  const sealed = store.get(REFRESH_COOKIE)?.value;
  const refreshToken = sealed ? openRefreshToken(sealed, secret) : null;
  const fresh = refreshToken ? await redeemRefreshToken(refreshToken) : null;
  if (!fresh) return stillValid ? session.accessToken : null;

  // The cookies keep the sign-in's own end, not a new 24 hours.
  const endsAt =
    Number(session.sessionExpiresAt) || now + SESSION_MAX_AGE * 1000;
  const options = sessionCookieOptions(
    Math.max(1, Math.floor((endsAt - now) / 1000)),
  );
  store.set(
    SESSION_COOKIE,
    signSession({
      ...session,
      accessToken: fresh.accessToken,
      expiresAt: fresh.expiresAt,
      sessionExpiresAt: endsAt,
    }),
    options,
  );
  store.set(
    REFRESH_COOKIE,
    sealRefreshToken(fresh.refreshToken, secret),
    options,
  );
  return fresh.accessToken;
}
