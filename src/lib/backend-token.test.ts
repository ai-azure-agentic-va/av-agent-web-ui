import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openRefreshToken, sealRefreshToken } from "./refresh-token";

// The cookie jar the route sees, and what it writes back.
const jar = new Map<string, string>();
const written: Array<{ name: string; value: string; maxAge: number }> = [];
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      jar.has(name) ? { name, value: jar.get(name)! } : undefined,
    set: (name: string, value: string, options: { maxAge: number }) => {
      written.push({ name, value, maxAge: options.maxAge });
    },
  }),
}));

// msal-auth is "server-only" and talks to Entra: stand in for signing and redeeming.
const redeemRefreshToken = vi.fn();
vi.mock("@/lib/msal-auth", () => ({
  SESSION_COOKIE: "app_session",
  REFRESH_COOKIE: "app_refresh",
  SESSION_MAX_AGE: 86400,
  signSession: (payload: object) => JSON.stringify(payload),
  verifySession: (token: string) => {
    try {
      return JSON.parse(token);
    } catch {
      return null;
    }
  },
  redeemRefreshToken: (...args: unknown[]) => redeemRefreshToken(...args),
}));

const { getBackendAccessToken } = await import("./backend-token");

const SECRET = "test-secret";
const NOW = 1_800_000_000_000;
const MINUTE = 60_000;

function signIn(
  session: Record<string, unknown>,
  refreshToken: string | null = "rt-1",
) {
  jar.set(
    "app_session",
    JSON.stringify({ oid: "u1", name: "A User", ...session }),
  );
  if (refreshToken)
    jar.set("app_refresh", sealRefreshToken(refreshToken, SECRET));
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.stubEnv("AUTH_SECRET", SECRET);
  jar.clear();
  written.length = 0;
  redeemRefreshToken.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("the backend access token", () => {
  it("is none without a session", async () => {
    expect(await getBackendAccessToken()).toBeNull();
  });

  it("is the session's own while it has more than a few minutes left", async () => {
    signIn({
      accessToken: "at-1",
      expiresAt: NOW + 30 * MINUTE,
      sessionExpiresAt: NOW + 20 * 60 * MINUTE,
    });
    expect(await getBackendAccessToken()).toBe("at-1");
    expect(redeemRefreshToken).not.toHaveBeenCalled();
    expect(written).toEqual([]);
  });

  it("is renewed with the refresh token near its expiry, both cookies rewritten to the sign-in's end", async () => {
    const endsAt = NOW + 10 * 60 * MINUTE;
    signIn({
      accessToken: "at-1",
      expiresAt: NOW + 2 * MINUTE,
      sessionExpiresAt: endsAt,
    });
    redeemRefreshToken.mockResolvedValue({
      accessToken: "at-2",
      expiresAt: NOW + 60 * MINUTE,
      refreshToken: "rt-2",
    });

    expect(await getBackendAccessToken()).toBe("at-2");
    expect(redeemRefreshToken).toHaveBeenCalledWith("rt-1");
    const session = written.find((w) => w.name === "app_session")!;
    expect(JSON.parse(session.value)).toMatchObject({
      oid: "u1",
      accessToken: "at-2",
      expiresAt: NOW + 60 * MINUTE,
      sessionExpiresAt: endsAt,
    });
    const refresh = written.find((w) => w.name === "app_refresh")!;
    expect(openRefreshToken(refresh.value, SECRET)).toBe("rt-2");
    expect(session.maxAge).toBe(10 * 60 * 60);
    expect(refresh.maxAge).toBe(10 * 60 * 60);
  });

  it("is renewed after it has expired, within the sign-in", async () => {
    signIn({
      accessToken: "at-1",
      expiresAt: NOW - 30 * MINUTE,
      sessionExpiresAt: NOW + MINUTE * 600,
    });
    redeemRefreshToken.mockResolvedValue({
      accessToken: "at-2",
      expiresAt: NOW + 60 * MINUTE,
      refreshToken: "rt-1",
    });
    expect(await getBackendAccessToken()).toBe("at-2");
  });

  it("keeps a token that is still valid when Entra won't renew it, and gives none once it has expired", async () => {
    redeemRefreshToken.mockResolvedValue(null);
    signIn({
      accessToken: "at-1",
      expiresAt: NOW + 2 * MINUTE,
      sessionExpiresAt: NOW + 600 * MINUTE,
    });
    expect(await getBackendAccessToken()).toBe("at-1");

    signIn({
      accessToken: "at-1",
      expiresAt: NOW - MINUTE,
      sessionExpiresAt: NOW + 600 * MINUTE,
    });
    expect(await getBackendAccessToken()).toBeNull();
    expect(written).toEqual([]);
  });

  it("is none once the 24-hour sign-in is over, whatever the token", async () => {
    signIn({
      accessToken: "at-1",
      expiresAt: NOW + 30 * MINUTE,
      sessionExpiresAt: NOW - 1,
    });
    expect(await getBackendAccessToken()).toBeNull();
    expect(redeemRefreshToken).not.toHaveBeenCalled();
  });

  it("is none for an expired token with no refresh cookie, or one sealed with another secret", async () => {
    signIn(
      {
        accessToken: "at-1",
        expiresAt: NOW - MINUTE,
        sessionExpiresAt: NOW + 600 * MINUTE,
      },
      null,
    );
    expect(await getBackendAccessToken()).toBeNull();

    jar.set("app_refresh", sealRefreshToken("rt-1", "another-secret"));
    expect(await getBackendAccessToken()).toBeNull();
    expect(redeemRefreshToken).not.toHaveBeenCalled();
  });
});
