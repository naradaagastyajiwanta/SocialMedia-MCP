import { describe, expect, it, vi } from "vitest";
import type { Account, Draft } from "../../src/domain/types.js";
import { createInstagramAdapter } from "../../src/platforms/instagram/index.js";
import { validateInstagram } from "../../src/platforms/instagram/validate.js";
import { fakeFetch, fixture } from "../helpers/fake-fetch.js";

const cfg = { appId: "APP", appSecret: "SECRET", redirectUri: "https://social.example.com/oauth/instagram/callback" };
const IG = "17841400000000001";
const account: Account = {
  id: "a1",
  platform: "instagram",
  handle: "@naj.test",
  externalId: IG,
  expiresAt: null,
  meta: {},
  createdAt: 0,
};
const draft = (media: Draft["media"], extra: Partial<Draft> = {}): Draft => ({
  id: "d1",
  accountIds: ["a1"],
  caption: "hello",
  media,
  options: {},
  scheduledAt: null,
  status: "draft",
  results: {},
  createdAt: 0,
  updatedAt: 0,
  ...extra,
});
const img = (n = 1) => ({ url: `https://cdn.example.com/${n}.jpg`, type: "image" as const });
const vid = (n = 1) => ({ url: `https://cdn.example.com/${n}.mp4`, type: "video" as const });

function setup(routes: Parameters<typeof fakeFetch>[0]) {
  const f = fakeFetch(routes);
  const sleep = vi.fn(() => Promise.resolve());
  const adapter = createInstagramAdapter({
    ...cfg,
    fetch: f.fetch,
    tuning: { sleep, pollIntervalMs: 1000, pollMaxAttempts: 3, imagePollIntervalMs: 10, imagePollMaxAttempts: 4 },
  });
  return { f, sleep, adapter, read: adapter.read!, auth: adapter.auth! };
}
const ctx = { account, accessToken: "TOKEN" };
const publish = (adapter: ReturnType<typeof setup>["adapter"], d: Draft) =>
  adapter.publish({ account, draft: d, accessToken: "TOKEN" });

describe("instagram OAuth", () => {
  it("builds the authorize URL with scopes and state", () => {
    const url = new URL(setup({}).auth.authorizeUrl("STATE123"));
    expect(url.origin + url.pathname).toBe("https://www.instagram.com/oauth/authorize");
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      client_id: "APP",
      redirect_uri: cfg.redirectUri,
      response_type: "code",
      state: "STATE123",
    });
    expect(url.searchParams.get("scope")).toContain("instagram_business_content_publish");
  });

  it.each([
    ["wrapped", "token-exchange"],
    ["flat", "token-exchange-flat"],
  ])("connects an account (%s token response)", async (_n, file) => {
    const { auth, f } = setup({
      "POST /oauth/access_token": { body: fixture("instagram", file) },
      "GET /access_token": { body: fixture("instagram", "long-token") },
      "GET /me": { body: fixture("instagram", "me") },
    });
    const before = Math.floor(Date.now() / 1000);
    const acc = await auth.completeAuthorization("CODE");
    expect(acc).toMatchObject({ externalId: IG, handle: "@naj.test", accessToken: "LONG_TOKEN" });
    expect(acc.expiresAt).toBeGreaterThanOrEqual(before + 5183944);
    const exchange = f.calls[0]!;
    expect(Object.fromEntries(exchange.form)).toMatchObject({
      client_id: "APP",
      client_secret: "SECRET",
      grant_type: "authorization_code",
      code: "CODE",
      redirect_uri: cfg.redirectUri,
    });
    expect(f.calls[1]!.query.get("grant_type")).toBe("ig_exchange_token");
    expect(f.calls[1]!.query.get("access_token")).toBe("SHORT_TOKEN");
  });

  it("refreshes a long-lived token", async () => {
    const { auth, f } = setup({ "GET /refresh_access_token": { body: fixture("instagram", "long-token") } });
    const r = await auth.refresh({ accessToken: "OLD" });
    expect(r.accessToken).toBe("LONG_TOKEN");
    expect(f.calls[0]!.query.get("grant_type")).toBe("ig_refresh_token");
  });

  it("maps an invalid code to a readable error", async () => {
    const { auth } = setup({
      "POST /oauth/access_token": {
        status: 400,
        body: {
          error_type: "OAuthException",
          code: 400,
          error_message: "Matching code was not found or was already used",
        },
      },
    });
    await expect(auth.completeAuthorization("BAD")).rejects.toMatchObject({ code: "PLATFORM_REJECTED" });
  });
});

describe("instagram read", () => {
  it("reads the profile", async () => {
    const { read } = setup({ "GET /me": { body: fixture("instagram", "me") } });
    expect(await read.getProfile(ctx)).toEqual({
      handle: "@naj.test",
      name: "Naj Test",
      accountType: "BUSINESS",
      followers: 1204,
      following: 180,
      mediaCount: 42,
    });
  });

  it("lists posts, preferring the product type (REELS/FEED)", async () => {
    const { read, f } = setup({ "GET /me/media": { body: fixture("instagram", "media-list") } });
    const posts = await read.listPosts(ctx, { limit: 2 });
    expect(posts).toHaveLength(2);
    expect(posts[0]).toMatchObject({
      id: "111",
      mediaType: "FEED",
      likes: 10,
      comments: 2,
      permalink: "https://www.instagram.com/p/AAA/",
    });
    expect(posts[1]).toMatchObject({ id: "222", mediaType: "REELS" });
    expect(f.calls[0]!.query.get("limit")).toBe("2");
  });

  it("reads insights, accepting both value shapes", async () => {
    const { read } = setup({ "GET /111/insights": { body: fixture("instagram", "insights") } });
    expect(await read.getPostInsights(ctx, "111")).toEqual([
      { name: "reach", value: 900 },
      { name: "likes", value: 10 },
      { name: "total_interactions", value: 15 },
    ]);
  });

  it("falls back to one metric at a time when a metric is unsupported", async () => {
    const { read, f } = setup({
      "GET /111/insights": (call) => {
        const m = call.query.get("metric")!;
        if (m.includes(",")) return { status: 400, body: fixture("instagram", "error-metric") };
        if (m === "views" || m.startsWith("ig_reels_") || m === "reels_skip_rate") {
          return { status: 400, body: fixture("instagram", "error-metric") };
        }
        return { body: { data: [{ name: m, values: [{ value: 1 }] }] } };
      },
    });
    const out = await read.getPostInsights(ctx, "111");
    expect(out.map((o) => o.name)).toEqual(["reach", "likes", "comments", "saved", "shares", "total_interactions"]);
    expect(f.count("GET /111/insights")).toBe(1 + 10);
  });

  it("reads Instagram Reels watch time and skip rate via getVideoRetention", async () => {
    const { read } = setup({
      "GET /222/insights": {
        body: {
          data: [
            { name: "ig_reels_avg_watch_time", values: [{ value: 7450 }] },
            { name: "ig_reels_video_view_total_time", values: [{ value: 120000 }] },
            { name: "reels_skip_rate", values: [{ value: 28.4 }] },
          ],
        },
      },
    });
    const res = await read.getVideoRetention!(ctx, "222");
    expect(res).toMatchObject({
      platform: "instagram",
      postId: "222",
      avgWatchSeconds: 7.45,
      skipRatePct: 28.4,
      curveSupported: false,
      points: [],
    });
    expect(res.note).toMatch(/does not expose a per-second retention curve/);
  });

  it("reports a rejection when no metric works", async () => {
    const { read } = setup({ "GET /111/insights": { status: 400, body: fixture("instagram", "error-metric") } });
    await expect(read.getPostInsights(ctx, "111")).rejects.toMatchObject({
      code: "PLATFORM_REJECTED",
      message: expect.stringContaining("metric"),
    });
  });

  it("lists comments", async () => {
    const { read } = setup({ "GET /111/comments": { body: fixture("instagram", "comments") } });
    expect(await read.listComments(ctx, "111", { limit: 5 })).toEqual([
      { id: "c1", text: "Nice!", username: "someone", timestamp: "2026-12-01T11:00:00+0000" },
    ]);
  });
});

describe("instagram errors", () => {
  it("maps an expired token (code 190) to AUTH_EXPIRED without retrying", async () => {
    const { read, f } = setup({ "GET /me": { status: 400, body: fixture("instagram", "error-190") } });
    await expect(read.getProfile(ctx)).rejects.toMatchObject({
      code: "AUTH_EXPIRED",
      message: expect.stringContaining("reconnect"),
    });
    expect(f.count("GET /me")).toBe(1);
  });

  it("maps request limits (code 4) to RATE_LIMITED", async () => {
    const { read } = setup({ "GET /me": { status: 400, body: fixture("instagram", "error-rate") } });
    await expect(read.getProfile(ctx)).rejects.toMatchObject({ code: "RATE_LIMITED" });
  });

  it("rejects responses that do not match the expected shape", async () => {
    const { read } = setup({ "GET /me": { body: { surprise: true } } });
    await expect(read.getProfile(ctx)).rejects.toMatchObject({
      code: "PLATFORM_REJECTED",
      message: expect.stringContaining("Unexpected Instagram response"),
    });
  });

  it("never puts the access token in an error message", async () => {
    const { read } = setup({ "GET /me": { status: 400, body: fixture("instagram", "error-190") } });
    await expect(read.getProfile({ ...ctx, accessToken: "SUPER_SECRET_TOKEN" })).rejects.not.toMatchObject({
      message: expect.stringContaining("SUPER_SECRET_TOKEN"),
    });
  });
});

describe("instagram publish", () => {
  it("publishes one image: container, then media_publish exactly once", async () => {
    const { adapter, f, sleep } = setup({
      [`POST /${IG}/media`]: { body: { id: "CONT1" } },
      "GET /CONT1": [{ body: { status_code: "IN_PROGRESS" } }, { body: { status_code: "FINISHED" } }],
      [`POST /${IG}/media_publish`]: { body: { id: "MEDIA1" } },
      "GET /MEDIA1": { body: { permalink: "https://www.instagram.com/p/XYZ/" } },
    });
    const r = await publish(adapter, draft([img()]));
    expect(r).toEqual({ ok: true, postId: "MEDIA1", url: "https://www.instagram.com/p/XYZ/" });
    expect(Object.fromEntries(f.calls[0]!.form)).toMatchObject({
      image_url: "https://cdn.example.com/1.jpg",
      caption: "hello",
      access_token: "TOKEN",
    });
    // Live bug: publishing right after creation gave "Media ID is not available". Wait until FINISHED first.
    const order = f.calls.map((c) => `${c.method} ${c.path}`);
    expect(order.slice(0, 4)).toEqual([`POST /${IG}/media`, "GET /CONT1", "GET /CONT1", `POST /${IG}/media_publish`]);
    expect(f.calls[3]!.form.get("creation_id")).toBe("CONT1");
    expect(f.count(`POST /${IG}/media_publish`)).toBe(1);
    expect(sleep).toHaveBeenCalledTimes(1);
    expect(sleep).toHaveBeenCalledWith(10); // images poll fast, videos slowly
  });

  it("does NOT publish an image that never becomes ready", async () => {
    const { adapter, f } = setup({
      [`POST /${IG}/media`]: { body: { id: "C" } },
      "GET /C": { body: { status_code: "IN_PROGRESS" } },
    });
    await expect(publish(adapter, draft([img()]))).rejects.toMatchObject({
      message: expect.stringContaining("Nothing was published"),
    });
    expect(f.count(`POST /${IG}/media_publish`)).toBe(0);
    expect(f.count("GET /C")).toBe(4);
  });

  it("still succeeds when only the permalink lookup fails", async () => {
    const { adapter } = setup({
      [`POST /${IG}/media`]: { body: { id: "C" } },
      "GET /C": { body: { status_code: "FINISHED" } },
      [`POST /${IG}/media_publish`]: { body: { id: "M" } },
      "GET /M": { status: 500, body: {} },
    });
    expect(await publish(adapter, draft([img()]))).toEqual({ ok: true, postId: "M" });
  });

  it("publishes a single video as a Reel after waiting for processing", async () => {
    const { adapter, f, sleep } = setup({
      [`POST /${IG}/media`]: { body: { id: "REEL1" } },
      "GET /REEL1": [
        { body: { status_code: "IN_PROGRESS" } },
        { body: { status_code: "IN_PROGRESS" } },
        { body: { status_code: "FINISHED" } },
      ],
      [`POST /${IG}/media_publish`]: { body: { id: "M" } },
      "GET /M": { body: {} },
    });
    const r = await publish(adapter, draft([vid()], { options: { share_to_feed: false } }));
    expect(r.ok).toBe(true);
    expect(Object.fromEntries(f.calls[0]!.form)).toMatchObject({
      media_type: "REELS",
      video_url: "https://cdn.example.com/1.mp4",
      share_to_feed: "false",
    });
    expect(sleep).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledWith(1000);
  });

  it("does NOT publish when video processing fails", async () => {
    const { adapter, f } = setup({
      [`POST /${IG}/media`]: { body: { id: "R" } },
      "GET /R": { body: { status_code: "ERROR", status: "2207026" } },
    });
    await expect(publish(adapter, draft([vid()]))).rejects.toMatchObject({
      code: "PLATFORM_REJECTED",
      message: expect.stringContaining("could not process"),
    });
    expect(f.count(`POST /${IG}/media_publish`)).toBe(0);
  });

  it("does NOT publish when processing never finishes", async () => {
    const { adapter, f, sleep } = setup({
      [`POST /${IG}/media`]: { body: { id: "R" } },
      "GET /R": { body: { status_code: "IN_PROGRESS" } },
    });
    await expect(publish(adapter, draft([vid()]))).rejects.toMatchObject({
      message: expect.stringContaining("Nothing was published"),
    });
    expect(f.count(`POST /${IG}/media_publish`)).toBe(0);
    expect(sleep).toHaveBeenCalledTimes(2);
  });

  it("publishes a carousel: children first, then the parent with their ids", async () => {
    const { adapter, f } = setup({
      [`POST /${IG}/media`]: [
        { body: { id: "K1" } },
        { body: { id: "K2" } },
        { body: { id: "K3" } },
        { body: { id: "PARENT" } },
      ],
      "GET /K1": { body: { status_code: "FINISHED" } },
      "GET /K2": { body: { status_code: "FINISHED" } },
      "GET /K3": { body: { status_code: "FINISHED" } },
      "GET /PARENT": { body: { status_code: "FINISHED" } },
      [`POST /${IG}/media_publish`]: { body: { id: "M" } },
      "GET /M": { body: {} },
    });
    const r = await publish(adapter, draft([img(1), vid(2), img(3)]));
    expect(r.ok).toBe(true);
    for (const child of ["K1", "K2", "K3"]) expect(f.count(`GET /${child}`)).toBe(1); // every child is FINISHED before the parent
    const forms = f.calls.filter((c) => c.path === `/${IG}/media`).map((c) => Object.fromEntries(c.form));
    expect(forms[0]).toMatchObject({ image_url: "https://cdn.example.com/1.jpg", is_carousel_item: "true" });
    expect(forms[1]).toMatchObject({
      media_type: "VIDEO",
      video_url: "https://cdn.example.com/2.mp4",
      is_carousel_item: "true",
    });
    expect(forms[3]).toMatchObject({ media_type: "CAROUSEL", children: "K1,K2,K3", caption: "hello" });
    expect(f.calls.find((c) => c.path === `/${IG}/media_publish`)!.form.get("creation_id")).toBe("PARENT");
  });

  it("NEVER retries media_publish: an unknown outcome is reported, not repeated", async () => {
    const { adapter, f } = setup({
      [`POST /${IG}/media`]: { body: { id: "C" } },
      "GET /C": { body: { status_code: "FINISHED" } },
      [`POST /${IG}/media_publish`]: { status: 503, body: {} },
    });
    await expect(publish(adapter, draft([img()]))).rejects.toMatchObject({
      code: "NETWORK",
      message: expect.stringContaining("Check the account before retrying"),
    });
    expect(f.count(`POST /${IG}/media_publish`)).toBe(1);
  });

  it("surfaces a clean rejection from Instagram (no token, no stack)", async () => {
    const { adapter } = setup({
      [`POST /${IG}/media`]: {
        status: 400,
        body: { error: { message: "Only photo or video can be accepted as media type.", code: 9004 } },
      },
    });
    await expect(publish(adapter, draft([img()]))).rejects.toMatchObject({
      code: "PLATFORM_REJECTED",
      message: expect.stringContaining("Only photo or video"),
    });
  });

  it("refuses an account without an Instagram id", async () => {
    const { adapter } = setup({});
    await expect(
      adapter.publish({ account: { ...account, externalId: null }, draft: draft([img()]), accessToken: "T" }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
  });
});

describe("validateInstagram", () => {
  const ok = { caption: "hi", media: [img()], options: {} };

  it("accepts a normal post", () => expect(validateInstagram(ok)).toEqual([]));
  it("requires media", () => expect(validateInstagram({ ...ok, media: [] })[0]).toMatch(/at least one/));
  it("limits the carousel to 10 items", () =>
    expect(validateInstagram({ ...ok, media: Array.from({ length: 11 }, (_, i) => img(i)) })[0]).toMatch(/at most 10/));
  it("limits the caption to 2200 characters", () =>
    expect(validateInstagram({ ...ok, caption: "a".repeat(2201) })[0]).toMatch(/2201.*2200/));
  it("limits hashtags to 30", () =>
    expect(
      validateInstagram({ ...ok, caption: Array.from({ length: 31 }, (_, i) => `#tag${i}`).join(" ") })[0],
    ).toMatch(/31 hashtags/));
  it("counts unicode hashtags", () => expect(validateInstagram({ ...ok, caption: "#日本語 #café" })).toEqual([]));
  it("requires public https media URLs", () =>
    expect(validateInstagram({ ...ok, media: [{ url: "http://x.test/a.jpg", type: "image" }] })[0]).toMatch(/https/));
});

describe("instagram code exchange (shapes seen live)", () => {
  it("accepts the live shape: a flat object, permissions as a list, user_id as a number", async () => {
    const { auth } = setup({
      "POST /oauth/access_token": {
        body: {
          access_token: "SHORT",
          user_id: 12345,
          permissions: ["instagram_business_basic", "instagram_business_content_publish"],
        },
      },
      "GET /access_token": { body: fixture("instagram", "long-token") },
      "GET /me": { body: { user_id: "17841400000000001", username: "naj.test", account_type: "BUSINESS" } },
    });
    expect(await auth.completeAuthorization("CODE")).toMatchObject({
      externalId: "17841400000000001",
      handle: "@naj.test",
    });
  });
});

describe("instagram unexpected responses", () => {
  it("describes the shape of the response, not its values", async () => {
    const { auth } = setup({ "POST /oauth/access_token": { body: { weird: { access_token: "LEAKME" }, n: 5 } } });
    const err = await auth.completeAuthorization("CODE").catch((e: unknown) => e);
    expect(err).toMatchObject({
      code: "PLATFORM_REJECTED",
      message: expect.stringContaining("{weird: {access_token: string}, n: number}"),
    });
    expect(String((err as Error).message)).not.toContain("LEAKME");
  });
});

describe("instagram comments", () => {
  const MEDIA_ID = "17895695668004550";
  const COMMENT_ID = "17873440459141021";

  it("posts a top-level comment to /{media-id}/comments", async () => {
    const { adapter, f } = setup({
      [`POST /${MEDIA_ID}/comments`]: { body: fixture("instagram", "comment-created") },
    });
    const res = await adapter.comments!.createComment({
      account,
      postId: MEDIA_ID,
      text: "Nice post!",
      accessToken: "TOKEN",
    });
    expect(res).toEqual({ id: "17922000000000001" });
    expect(f.calls).toHaveLength(1);
    expect(f.calls[0]!.form.get("message")).toBe("Nice post!");
    expect(f.calls[0]!.form.get("access_token")).toBe("TOKEN");
  });

  it("replies to an existing comment via /{comment-id}/replies", async () => {
    const { adapter, f } = setup({
      [`POST /${COMMENT_ID}/replies`]: { body: fixture("instagram", "comment-created") },
    });
    const res = await adapter.comments!.replyComment({
      account,
      commentId: COMMENT_ID,
      text: "Thank you!",
      accessToken: "TOKEN",
    });
    expect(res).toEqual({ id: "17922000000000001" });
    expect(f.calls).toHaveLength(1);
    expect(f.calls[0]!.form.get("message")).toBe("Thank you!");
  });

  it("validates comment text and rejects non-digit ids without calling Meta", async () => {
    const { adapter, f } = setup({});
    const comments = adapter.comments!;
    expect(comments.validate("   ")).toHaveLength(1);
    expect(comments.validate("a".repeat(2201))).toHaveLength(1);
    expect(comments.validate("a".repeat(2200))).toEqual([]);

    for (const bad of ["", "abc", "../me", "123/replies"]) {
      expect(comments.validatePostId!(bad)).toBeDefined();
      expect(comments.validateCommentId!(bad)).toBeDefined();
      await expect(
        comments.createComment({ account, postId: bad, text: "hi", accessToken: "TOKEN" }),
      ).rejects.toMatchObject({ code: "INVALID_INPUT" });
      await expect(
        comments.replyComment({ account, commentId: bad, text: "hi", accessToken: "TOKEN" }),
      ).rejects.toMatchObject({ code: "INVALID_INPUT" });
    }
    expect(f.calls).toHaveLength(0);
  });

  it("maps Meta error responses cleanly", async () => {
    const expired = setup({ [`POST /${MEDIA_ID}/comments`]: { status: 400, body: fixture("instagram", "error-190") } });
    await expect(
      expired.adapter.comments!.createComment({ account, postId: MEDIA_ID, text: "hi", accessToken: "TOKEN" }),
    ).rejects.toMatchObject({ code: "AUTH_EXPIRED" });

    const limited = setup({
      [`POST /${COMMENT_ID}/replies`]: { status: 400, body: fixture("instagram", "error-rate") },
    });
    await expect(
      limited.adapter.comments!.replyComment({ account, commentId: COMMENT_ID, text: "hi", accessToken: "TOKEN" }),
    ).rejects.toMatchObject({ code: "RATE_LIMITED" });

    const rejected = setup({
      [`POST /${MEDIA_ID}/comments`]: { status: 400, body: { error: { code: 100, message: "Comments disabled" } } },
    });
    await expect(
      rejected.adapter.comments!.createComment({ account, postId: MEDIA_ID, text: "hi", accessToken: "TOKEN" }),
    ).rejects.toMatchObject({ code: "PLATFORM_REJECTED" });
  });

  it("never retries a failed POST and warns to check the post on network error", async () => {
    const failing = vi.fn(() => Promise.reject(new Error("socket hang up")));
    const adapter = createInstagramAdapter({ ...cfg, fetch: failing });
    await expect(
      adapter.comments!.createComment({ account, postId: MEDIA_ID, text: "hi", accessToken: "TOKEN" }),
    ).rejects.toMatchObject({ code: "NETWORK", message: expect.stringMatching(/Check the post before retrying/) });
    expect(failing).toHaveBeenCalledTimes(1);

    const failingReply = vi.fn(() => Promise.reject(new Error("timeout")));
    const replyAdapter = createInstagramAdapter({ ...cfg, fetch: failingReply });
    await expect(
      replyAdapter.comments!.replyComment({ account, commentId: COMMENT_ID, text: "hi", accessToken: "TOKEN" }),
    ).rejects.toMatchObject({ code: "NETWORK", message: expect.stringMatching(/Check the post before retrying/) });
    expect(failingReply).toHaveBeenCalledTimes(1);
  });
});
