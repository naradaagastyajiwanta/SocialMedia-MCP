import { afterEach, describe, expect, it, vi } from "vitest";
import { AppError } from "../../src/core/errors.js";
import type { PlatformAuth } from "../../src/platforms/types.js";
import { fakeAdapter, testContext } from "../helpers/context.js";

const NOW = 1_800_000_000;
const DAY = 86_400;

function fakeAuth(overrides: Partial<PlatformAuth> = {}): PlatformAuth & { refreshCalls: string[] } {
  const refreshCalls: string[] = [];
  return {
    refreshCalls,
    authorizeUrl: (state) => `https://auth.example.com/authorize?state=${state}`,
    completeAuthorization: () =>
      Promise.resolve({
        externalId: "99",
        handle: "@new",
        accessToken: "tok-new",
        expiresAt: NOW + 60 * DAY,
        meta: { a: 1 },
      }),
    refresh: ({ accessToken: t }) => {
      refreshCalls.push(t);
      return Promise.resolve({ accessToken: `${t}-refreshed`, expiresAt: NOW + 60 * DAY });
    },
    ...overrides,
  };
}
const setup = (auth = fakeAuth()) => ({
  ctx: testContext([fakeAdapter("instagram", undefined, undefined, { auth })]),
  auth,
});
const stateOf = (url: string) => new URL(url).searchParams.get("state")!;

afterEach(() => vi.useRealTimers());

describe("oauthService.begin / complete", () => {
  it("returns an authorize URL carrying a random one-time state", () => {
    const { ctx } = setup();
    const a = ctx.oauthService.begin("instagram");
    const b = ctx.oauthService.begin("instagram");
    expect(stateOf(a.authorizeUrl)).toMatch(/^[0-9a-f]{48}$/);
    expect(stateOf(a.authorizeUrl)).not.toBe(stateOf(b.authorizeUrl));
    expect(a.expiresInSeconds).toBe(600);
  });

  it("connects the account, stores the token encrypted, and audits", async () => {
    const { ctx } = setup();
    const state = stateOf(ctx.oauthService.begin("instagram").authorizeUrl);
    const acc = await ctx.oauthService.complete("instagram", state, "CODE");
    expect(acc).toMatchObject({ platform: "instagram", handle: "@new", externalId: "99", expiresAt: NOW + 60 * DAY });
    expect(ctx.accounts.getAccessToken(acc.id)).toBe("tok-new");
    expect(ctx.audit.recent()[0]).toMatchObject({ action: "connect_account" });
    expect(JSON.stringify(ctx.audit.recent())).not.toContain("tok-new");
  });

  it("a state works only once", async () => {
    const { ctx } = setup();
    const state = stateOf(ctx.oauthService.begin("instagram").authorizeUrl);
    await ctx.oauthService.complete("instagram", state, "CODE");
    await expect(ctx.oauthService.complete("instagram", state, "CODE")).rejects.toMatchObject({
      code: "INVALID_INPUT",
    });
    expect(ctx.accounts.list()).toHaveLength(1);
  });

  it("rejects an unknown state without calling the platform", async () => {
    const complete = vi.fn();
    const { ctx } = setup(fakeAuth({ completeAuthorization: complete }));
    await expect(ctx.oauthService.complete("instagram", "forged", "CODE")).rejects.toMatchObject({
      code: "INVALID_INPUT",
    });
    expect(complete).not.toHaveBeenCalled();
  });

  it("rejects an expired state", async () => {
    vi.useFakeTimers({ now: NOW * 1000 });
    const { ctx } = setup();
    const state = stateOf(ctx.oauthService.begin("instagram").authorizeUrl);
    vi.setSystemTime((NOW + 601) * 1000);
    await expect(ctx.oauthService.complete("instagram", state, "CODE")).rejects.toMatchObject({
      code: "INVALID_INPUT",
    });
  });

  it("a state issued for one platform cannot complete another", async () => {
    const ctx = testContext([
      fakeAdapter("instagram", undefined, undefined, { auth: fakeAuth() }),
      fakeAdapter("youtube", undefined, undefined, { auth: fakeAuth() }),
    ]);
    const state = stateOf(ctx.oauthService.begin("instagram").authorizeUrl);
    await expect(ctx.oauthService.complete("youtube", state, "CODE")).rejects.toMatchObject({ code: "INVALID_INPUT" });
  });

  it("reconnecting the same account updates it instead of duplicating", async () => {
    const { ctx } = setup();
    for (let i = 0; i < 2; i++)
      await ctx.oauthService.complete("instagram", stateOf(ctx.oauthService.begin("instagram").authorizeUrl), "C");
    expect(ctx.accounts.list()).toHaveLength(1);
  });

  it("explains when a platform cannot be connected", () => {
    const ctx = testContext([fakeAdapter("linkedin")]);
    expect(() => ctx.oauthService.begin("linkedin")).toThrow(/not available/);
    expect(() => ctx.oauthService.begin("tiktok")).toThrow(AppError);
  });

  it("consumes the state even when the platform rejects the code", async () => {
    const { ctx } = setup(
      fakeAuth({ completeAuthorization: () => Promise.reject(new AppError("PLATFORM_REJECTED", "bad code")) }),
    );
    const state = stateOf(ctx.oauthService.begin("instagram").authorizeUrl);
    await expect(ctx.oauthService.complete("instagram", state, "X")).rejects.toThrow("bad code");
    await expect(ctx.oauthService.complete("instagram", state, "X")).rejects.toMatchObject({ code: "INVALID_INPUT" });
  });

  it("completeAll saves and audits multiple accounts in one authorization", async () => {
    const { ctx } = setup(
      fakeAuth({
        completeAuthorizationAll: () =>
          Promise.resolve([
            { externalId: "p1", handle: "Page One", accessToken: "t1", expiresAt: null, meta: {} },
            { externalId: "p2", handle: "Page Two", accessToken: "t2", expiresAt: null, meta: {} },
          ]),
      }),
    );
    const state = stateOf(ctx.oauthService.begin("instagram").authorizeUrl);
    const saved = await ctx.oauthService.completeAll("instagram", state, "CODE");
    expect(saved.map((a) => a.handle)).toEqual(["Page One", "Page Two"]);
    expect(ctx.accounts.list()).toHaveLength(2);
    expect(ctx.accounts.getAccessToken(saved[0]!.id)).toBe("t1");
    expect(ctx.accounts.getAccessToken(saved[1]!.id)).toBe("t2");
    expect(ctx.audit.recent().filter((e) => e.action === "connect_account")).toHaveLength(2);
  });

  it("generates and verifies S256 PKCE code_challenge and code_verifier when usePkce is enabled", async () => {
    let seenChallenge = "";
    let seenVerifier = "";
    const { createHash } = await import("node:crypto");
    const { ctx } = setup(
      fakeAuth({
        usePkce: true,
        authorizeUrl: (state, challenge) => {
          seenChallenge = challenge ?? "";
          return `https://auth.example.com/authorize?state=${state}&code_challenge=${seenChallenge}`;
        },
        completeAuthorization: (_code, verifier) => {
          seenVerifier = verifier ?? "";
          return Promise.resolve({
            externalId: "pkce-1",
            handle: "@pkce",
            accessToken: "tok-p",
            expiresAt: NOW + 3600,
            meta: {},
          });
        },
      }),
    );
    const { authorizeUrl } = ctx.oauthService.begin("instagram");
    const state = stateOf(authorizeUrl);
    expect(seenChallenge.length).toBeGreaterThan(20);
    await ctx.oauthService.complete("instagram", state, "CODE");
    expect(createHash("sha256").update(seenVerifier).digest("base64url")).toBe(seenChallenge);
  });
});

describe("oauthService.refreshExpiring", () => {
  const save = (ctx: ReturnType<typeof setup>["ctx"], id: string, expiresAt: number | undefined) =>
    ctx.accounts.save({
      platform: "instagram",
      handle: `@${id}`,
      externalId: id,
      accessToken: `tok-${id}`,
      ...(expiresAt !== undefined && { expiresAt }),
    });

  it("skips accounts it cannot refresh in the background: a missing refresh token, or an on-demand-only platform", async () => {
    const needsRefreshToken = fakeAuth({ requiresRefreshToken: true });
    const { ctx } = setup(needsRefreshToken);
    save(ctx, "no-refresh-token", NOW + DAY);
    expect(await ctx.oauthService.refreshExpiring(NOW)).toEqual({ refreshed: 0, failed: 0 });
    expect(needsRefreshToken.refreshCalls).toEqual([]);

    const onDemand = fakeAuth({ proactiveRefreshSeconds: 0 });
    const other = setup(onDemand);
    save(other.ctx, "short-lived", NOW - 10);
    await other.ctx.oauthService.refreshExpiring(NOW);
    expect(onDemand.refreshCalls).toEqual([]);
  });

  it("passes the stored refresh token to the platform and keeps a rotated one", async () => {
    const seen: (string | undefined)[] = [];
    const auth = fakeAuth({
      requiresRefreshToken: true,
      refresh: ({ refreshToken }) => {
        seen.push(refreshToken);
        return Promise.resolve({ accessToken: "new-access", refreshToken: "R2", expiresAt: NOW + 60 * DAY });
      },
    });
    const { ctx } = setup(auth);
    const id = ctx.accounts.save({
      platform: "instagram",
      handle: "@r",
      externalId: "r",
      accessToken: "a",
      refreshToken: "R1",
      expiresAt: NOW + DAY,
    });
    await ctx.oauthService.refreshExpiring(NOW);
    expect(seen).toEqual(["R1"]);
    expect(ctx.accounts.getRefreshToken(id)).toBe("R2");
  });

  it("refreshes only tokens expiring within a week", async () => {
    const { ctx, auth } = setup();
    const soon = save(ctx, "soon", NOW + 3 * DAY);
    const later = save(ctx, "later", NOW + 30 * DAY);
    save(ctx, "never", undefined);
    expect(await ctx.oauthService.refreshExpiring(NOW)).toEqual({ refreshed: 1, failed: 0 });
    expect(auth.refreshCalls).toEqual(["tok-soon"]);
    expect(ctx.accounts.getAccessToken(soon)).toBe("tok-soon-refreshed");
    expect(ctx.accounts.getAccessToken(later)).toBe("tok-later");
    expect(ctx.accounts.get(soon)?.expiresAt).toBe(NOW + 60 * DAY);
  });

  it("one failing account does not stop the others, and its old token is kept", async () => {
    let n = 0;
    const { ctx } = setup(
      fakeAuth({
        refresh: ({ accessToken: t }) =>
          n++ === 0
            ? Promise.reject(new AppError("PLATFORM_REJECTED", "too new"))
            : Promise.resolve({ accessToken: `${t}-r`, expiresAt: NOW + 60 * DAY }),
      }),
    );
    const a = save(ctx, "a", NOW + DAY);
    const b = save(ctx, "b", NOW + DAY);
    expect(await ctx.oauthService.refreshExpiring(NOW)).toEqual({ refreshed: 1, failed: 1 });
    expect([ctx.accounts.getAccessToken(a), ctx.accounts.getAccessToken(b)].sort()).toEqual(
      ["tok-a", "tok-b-r"].sort(),
    );
  });
});
