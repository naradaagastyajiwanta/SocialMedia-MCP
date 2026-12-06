import { describe, expect, it, vi } from "vitest";
import { AppError } from "../../src/core/errors.js";
import type { PlatformAuth } from "../../src/platforms/types.js";
import { fakeAdapter, testContext } from "../helpers/context.js";

const NOW = Math.floor(Date.now() / 1000);

function setup(opts: {
  expiresAt: number | null;
  refreshToken?: string;
  refresh?: PlatformAuth["refresh"];
  requiresRefreshToken?: boolean;
}) {
  const refresh = vi.fn(opts.refresh ?? (() => Promise.resolve({ accessToken: "NEW", expiresAt: NOW + 3600 })));
  const auth: PlatformAuth = {
    authorizeUrl: () => "https://x",
    completeAuthorization: () => Promise.reject(new Error("unused")),
    refresh,
    ...(opts.requiresRefreshToken !== undefined && { requiresRefreshToken: opts.requiresRefreshToken }),
  };
  const ctx = testContext([fakeAdapter("youtube", undefined, undefined, { auth })]);
  const id = ctx.accounts.save({
    platform: "youtube",
    handle: "@c",
    externalId: "UC1",
    accessToken: "OLD",
    ...(opts.expiresAt !== null && { expiresAt: opts.expiresAt }),
    ...(opts.refreshToken && { refreshToken: opts.refreshToken }),
  });
  return { ctx, id, refresh, account: ctx.accounts.get(id)! };
}

describe("tokenService.freshAccessToken", () => {
  it("returns the stored token without refreshing while it is valid", async () => {
    const { ctx, account, refresh } = setup({ expiresAt: NOW + 3600, refreshToken: "R" });
    expect(await ctx.tokens.freshAccessToken(account)).toBe("OLD");
    expect(refresh).not.toHaveBeenCalled();
  });

  it("never refreshes a token without an expiry", async () => {
    const { ctx, account, refresh } = setup({ expiresAt: null, refreshToken: "R" });
    expect(await ctx.tokens.freshAccessToken(account)).toBe("OLD");
    expect(refresh).not.toHaveBeenCalled();
  });

  it("refreshes an expired token, stores it and returns the new one", async () => {
    const { ctx, id, account, refresh } = setup({ expiresAt: NOW - 10, refreshToken: "R" });
    expect(await ctx.tokens.freshAccessToken(account)).toBe("NEW");
    expect(refresh).toHaveBeenCalledWith({ accessToken: "OLD", refreshToken: "R" });
    expect(ctx.accounts.getAccessToken(id)).toBe("NEW");
    expect(ctx.accounts.get(id)!.expiresAt).toBe(NOW + 3600);
    expect(ctx.accounts.getRefreshToken(id)).toBe("R");
  });

  it("refreshes shortly before expiry (two-minute margin)", async () => {
    const { ctx, account, refresh } = setup({ expiresAt: NOW + 60, refreshToken: "R" });
    await ctx.tokens.freshAccessToken(account);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("stores a rotated refresh token", async () => {
    const { ctx, id, account } = setup({
      expiresAt: NOW - 1,
      refreshToken: "R1",
      refresh: () => Promise.resolve({ accessToken: "NEW", refreshToken: "R2", expiresAt: NOW + 3600 }),
    });
    await ctx.tokens.freshAccessToken(account);
    expect(ctx.accounts.getRefreshToken(id)).toBe("R2");
  });

  it("shares one refresh between concurrent callers", async () => {
    const { ctx, account, refresh } = setup({ expiresAt: NOW - 1, refreshToken: "R" });
    const tokens = await Promise.all([1, 2, 3].map(() => ctx.tokens.freshAccessToken(account)));
    expect(tokens).toEqual(["NEW", "NEW", "NEW"]);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("asks to reconnect when the token expired and the platform refuses to refresh", async () => {
    const { ctx, account } = setup({
      expiresAt: NOW - 1,
      refreshToken: "R",
      refresh: () => Promise.reject(new AppError("AUTH_EXPIRED", "revoked")),
    });
    await expect(ctx.tokens.freshAccessToken(account)).rejects.toMatchObject({
      code: "AUTH_EXPIRED",
      message: expect.stringContaining("reconnect"),
    });
  });

  it("asks to reconnect when a refresh-token platform has no refresh token and the access token expired", async () => {
    const { ctx, account, refresh } = setup({ expiresAt: NOW - 1, requiresRefreshToken: true });
    await expect(ctx.tokens.freshAccessToken(account)).rejects.toMatchObject({ code: "AUTH_EXPIRED" });
    expect(refresh).not.toHaveBeenCalled();
  });

  it("still returns the old token when a refresh fails transiently but the token has not expired yet", async () => {
    const { ctx, account } = setup({
      expiresAt: NOW + 30,
      refreshToken: "R",
      refresh: () => Promise.reject(new AppError("NETWORK", "blip")),
    });
    expect(await ctx.tokens.freshAccessToken(account)).toBe("OLD");
  });

  it("fails when a transient refresh error hits an already expired token", async () => {
    const { ctx, account } = setup({
      expiresAt: NOW - 1,
      refreshToken: "R",
      refresh: () => Promise.reject(new AppError("NETWORK", "blip")),
    });
    await expect(ctx.tokens.freshAccessToken(account)).rejects.toMatchObject({ code: "AUTH_EXPIRED" });
  });
});
