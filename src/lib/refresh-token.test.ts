import { describe, expect, it } from "vitest";
import {
  RENEW_BEFORE_MS,
  needsRenewal,
  openRefreshToken,
  refreshTokenFromCache,
  sealRefreshToken,
  sessionOver,
} from "./refresh-token";

const SECRET = "test-secret";

describe("a sealed refresh token", () => {
  it("opens with the secret it was sealed with", () => {
    const sealed = sealRefreshToken("0.AAAA-refresh", SECRET);
    expect(sealed).not.toContain("refresh");
    expect(openRefreshToken(sealed, SECRET)).toBe("0.AAAA-refresh");
  });

  it("is sealed differently each time", () => {
    expect(sealRefreshToken("rt", SECRET)).not.toBe(
      sealRefreshToken("rt", SECRET),
    );
  });

  it("does not open with another secret, altered, or as junk", () => {
    const sealed = sealRefreshToken("rt", SECRET);
    expect(openRefreshToken(sealed, "other-secret")).toBeNull();
    const raw = Buffer.from(sealed, "base64url");
    raw[raw.length - 1] ^= 1;
    expect(openRefreshToken(raw.toString("base64url"), SECRET)).toBeNull();
    expect(openRefreshToken("not-a-token", SECRET)).toBeNull();
    expect(openRefreshToken("", SECRET)).toBeNull();
  });
});

describe("the refresh token in MSAL's cache", () => {
  it("is read from its RefreshToken entry", () => {
    const cache = JSON.stringify({
      Account: {},
      AccessToken: { a: { secret: "access" } },
      RefreshToken: {
        "uid.utid-login.microsoftonline.com-refreshtoken-client--": {
          secret: "the-rt",
        },
      },
    });
    expect(refreshTokenFromCache(cache)).toBe("the-rt");
  });

  it("is null when the cache has none or is not a cache", () => {
    expect(
      refreshTokenFromCache(JSON.stringify({ RefreshToken: {} })),
    ).toBeNull();
    expect(refreshTokenFromCache(JSON.stringify({}))).toBeNull();
    expect(refreshTokenFromCache("{not json")).toBeNull();
  });
});

describe("timing", () => {
  const now = 1_000_000_000;

  it("renews an access token in its last minutes, and a token without an expiry never", () => {
    expect(needsRenewal(now + RENEW_BEFORE_MS + 1, now)).toBe(false);
    expect(needsRenewal(now + RENEW_BEFORE_MS, now)).toBe(true);
    expect(needsRenewal(now - 1, now)).toBe(true);
    expect(needsRenewal(undefined, now)).toBe(false);
    expect(needsRenewal("soon", now)).toBe(false);
  });

  it("ends a session at its sign-in lifetime; an older session without one is left to its cookie", () => {
    expect(sessionOver(now + 1, now)).toBe(false);
    expect(sessionOver(now, now)).toBe(true);
    expect(sessionOver(undefined, now)).toBe(false);
  });
});
