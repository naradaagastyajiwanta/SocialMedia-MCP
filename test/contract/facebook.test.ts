import { describe, expect, it, vi } from "vitest";
import { AppError } from "../../src/core/errors.js";
import type { Account, Draft } from "../../src/domain/types.js";
import { createFacebookAdapter, facebookNotConfigured } from "../../src/platforms/facebook/index.js";
import { MAX_CAPTION, MAX_PHOTOS, validateFacebook } from "../../src/platforms/facebook/validate.js";
import { fakeFetch, fixture } from "../helpers/fake-fetch.js";

const cfg = { appId: "APP", appSecret: "SECRET", redirectUri: "https://social.example.com/oauth/facebook/callback" };
const PAGE = "10000000000000001";
const POST_ID = "10000000000000001_12345678901234567";

const account: Account = {
  id: "fb1",
  platform: "facebook",
  handle: "@najworks.studio",
  externalId: PAGE,
  expiresAt: null,
  meta: { pageId: PAGE, name: "Najworks Studio" },
  createdAt: 0,
};

const draft = (media: Draft["media"], extra: Partial<Draft> = {}): Draft => ({
  id: "d1",
  accountIds: ["fb1"],
  caption: "hello facebook",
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
  const adapter = createFacebookAdapter({
    ...cfg,
    fetch: f.fetch,
    tuning: { sleep, pollIntervalMs: 10, pollMaxAttempts: 3 },
  });
  return { f, sleep, adapter, read: adapter.read!, auth: adapter.auth! };
}

const ctx = { account, accessToken: "PAGE_ACCESS_TOKEN" };
const publish = (adapter: ReturnType<typeof setup>["adapter"], d: Draft) =>
  adapter.publish({ account, draft: d, accessToken: "PAGE_ACCESS_TOKEN" });

describe("facebook OAuth", () => {
  it("builds the authorize URL with auth_type=rerequest, scopes, and state", () => {
    const url = new URL(setup({}).auth.authorizeUrl("STATE123"));
    expect(url.origin + url.pathname).toBe("https://www.facebook.com/v27.0/dialog/oauth");
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      client_id: "APP",
      redirect_uri: cfg.redirectUri,
      response_type: "code",
      state: "STATE123",
      auth_type: "rerequest",
    });
    expect(url.searchParams.get("scope")).toContain("pages_manage_posts");
    expect(url.searchParams.get("scope")).toContain("pages_manage_engagement");
    expect(url.searchParams.get("scope")).toContain("pages_read_engagement");
  });

  it("connects a single managed Page with non-expiring page token", async () => {
    const { auth, f } = setup({
      "GET /oauth/access_token": [{ body: fixture("facebook", "token") }, { body: fixture("facebook", "long-token") }],
      "GET /me/accounts": { body: fixture("facebook", "accounts-single") },
    });
    const accounts = await auth.completeAuthorizationAll!("CODE");
    expect(accounts).toEqual([
      {
        externalId: PAGE,
        handle: "@najworks.studio",
        accessToken: "PAGE_ACCESS_TOKEN",
        expiresAt: null,
        meta: { pageId: PAGE, name: "Najworks Studio", username: "najworks.studio", category: "Media" },
      },
    ]);
    expect(f.calls[0]!.query.get("code")).toBe("CODE");
    expect(f.calls[1]!.query.get("grant_type")).toBe("fb_exchange_token");
    expect(f.calls[1]!.query.get("fb_exchange_token")).toBe("SHORT_USER_TOKEN");
    expect(f.calls[2]!.query.get("access_token")).toBe("LONG_USER_TOKEN");
  });

  it("rejects when 0 Pages are granted", async () => {
    const { auth } = setup({
      "GET /oauth/access_token": [{ body: fixture("facebook", "token") }, { body: fixture("facebook", "long-token") }],
      "GET /me/accounts": { body: fixture("facebook", "accounts-empty") },
    });
    await expect(auth.completeAuthorizationAll!("CODE")).rejects.toMatchObject({
      code: "INVALID_INPUT",
      message: expect.stringMatching(/No Facebook Page/),
    });
  });

  it("connects all granted Pages when multiple Pages are returned", async () => {
    const { auth } = setup({
      "GET /oauth/access_token": [{ body: fixture("facebook", "token") }, { body: fixture("facebook", "long-token") }],
      "GET /me/accounts": { body: fixture("facebook", "accounts-multiple") },
    });
    const accounts = await auth.completeAuthorizationAll!("CODE");
    expect(accounts).toEqual([
      {
        externalId: "10000000000000001",
        handle: "Page One",
        accessToken: "PAGE_TOKEN_1",
        expiresAt: null,
        meta: { pageId: "10000000000000001", name: "Page One", username: null, category: null },
      },
      {
        externalId: "10000000000000002",
        handle: "Page Two",
        accessToken: "PAGE_TOKEN_2",
        expiresAt: null,
        meta: { pageId: "10000000000000002", name: "Page Two", username: null, category: null },
      },
    ]);
  });

  it("rejects refresh with AUTH_EXPIRED", async () => {
    const { auth } = setup({});
    await expect(auth.refresh({ accessToken: "PAGE_ACCESS_TOKEN" })).rejects.toMatchObject({
      code: "AUTH_EXPIRED",
    });
  });

  it("maps an invalid code error to AUTH_EXPIRED or PLATFORM_REJECTED", async () => {
    const { auth } = setup({
      "GET /oauth/access_token": {
        status: 400,
        body: { error: { message: "This authorization code has been used.", code: 100 } },
      },
    });
    await expect(auth.completeAuthorization("USED")).rejects.toMatchObject({
      code: "PLATFORM_REJECTED",
      message: expect.stringMatching(/authorization code/),
    });
  });
});

describe("facebook validation", () => {
  it("rejects empty draft without caption or media", () => {
    expect(validateFacebook({ caption: "   ", media: [], options: {} })).toHaveLength(1);
  });

  it("allows text-only post and text + link post", () => {
    expect(validateFacebook({ caption: "hello", media: [], options: {} })).toEqual([]);
    expect(validateFacebook({ caption: "", media: [], options: { link: "https://example.com" } })).toEqual([]);
  });

  it("rejects link when media is attached or link is invalid", () => {
    expect(validateFacebook({ caption: "hi", media: [img()], options: { link: "https://example.com" } })).toHaveLength(
      1,
    );
    expect(validateFacebook({ caption: "hi", media: [], options: { link: "ftp://example.com" } })).toHaveLength(1);
  });

  it("allows 1 to 10 photos and rejects 11 photos", () => {
    expect(validateFacebook({ caption: "one", media: [img()], options: {} })).toEqual([]);
    expect(
      validateFacebook({ caption: "ten", media: Array.from({ length: MAX_PHOTOS }, (_, i) => img(i)), options: {} }),
    ).toEqual([]);
    expect(
      validateFacebook({
        caption: "eleven",
        media: Array.from({ length: MAX_PHOTOS + 1 }, (_, i) => img(i)),
        options: {},
      }),
    ).toHaveLength(1);
  });

  it("allows 1 video and rejects multiple videos or mixed photo+video", () => {
    expect(validateFacebook({ caption: "vid", media: [vid()], options: {} })).toEqual([]);
    expect(validateFacebook({ caption: "two", media: [vid(1), vid(2)], options: {} })).toHaveLength(1);
    expect(validateFacebook({ caption: "mix", media: [img(), vid()], options: {} })).toHaveLength(1);
  });

  it("validates mode, title, share_to_feed, https URLs, and caption length", () => {
    expect(
      validateFacebook({ caption: "reel", media: [vid()], options: { mode: "reel", share_to_feed: true } }),
    ).toEqual([]);
    expect(validateFacebook({ caption: "reel", media: [img()], options: { mode: "reel" } })).toHaveLength(1);
    expect(validateFacebook({ caption: "bad", media: [], options: { mode: "story" } })).toHaveLength(1);
    expect(validateFacebook({ caption: "bad", media: [vid()], options: { title: 123 } })).toHaveLength(1);
    expect(validateFacebook({ caption: "bad", media: [vid()], options: { share_to_feed: "yes" } })).toHaveLength(1);
    expect(
      validateFacebook({
        caption: "bad",
        media: [{ url: "http://cdn.example.com/1.jpg", type: "image" }],
        options: {},
      }),
    ).toHaveLength(1);
    expect(validateFacebook({ caption: "a".repeat(MAX_CAPTION + 1), media: [], options: {} })).toHaveLength(1);
  });
});

describe("facebook publish & delete", () => {
  it("publishes a text + link post", async () => {
    const { adapter, f } = setup({
      [`POST /${PAGE}/feed`]: { body: fixture("facebook", "post-id") },
      [`GET /${POST_ID}`]: { body: { permalink_url: "https://www.facebook.com/najworks.studio/posts/12345" } },
    });
    const res = await publish(adapter, draft([], { options: { link: "https://example.com/article" } }));
    expect(res).toEqual({
      ok: true,
      postId: POST_ID,
      url: "https://www.facebook.com/najworks.studio/posts/12345",
    });
    expect(Object.fromEntries(f.calls[0]!.form)).toMatchObject({
      message: "hello facebook",
      link: "https://example.com/article",
      access_token: "PAGE_ACCESS_TOKEN",
    });
  });

  it("publishes a single photo and prefers post_id", async () => {
    const { adapter, f } = setup({
      [`POST /${PAGE}/photos`]: { body: fixture("facebook", "photo-published") },
      "GET /10000000000000001_22222222222222223": {
        body: { permalink_url: "https://www.facebook.com/photo/?fbid=22222" },
      },
    });
    const res = await publish(adapter, draft([img()]));
    expect(res).toEqual({
      ok: true,
      postId: "10000000000000001_22222222222222223",
      url: "https://www.facebook.com/photo/?fbid=22222",
    });
    expect(Object.fromEntries(f.calls[0]!.form)).toMatchObject({
      url: "https://cdn.example.com/1.jpg",
      published: "true",
      message: "hello facebook",
    });
  });

  it("publishes a multi-photo post (unpublished photos then attached_media on feed)", async () => {
    const { adapter, f } = setup({
      [`POST /${PAGE}/photos`]: [{ body: { id: "PHOTO_1" } }, { body: { id: "PHOTO_2" } }],
      [`POST /${PAGE}/feed`]: { body: fixture("facebook", "post-id") },
      [`GET /${POST_ID}`]: { body: {} },
    });
    const res = await publish(adapter, draft([img(1), img(2)]));
    expect(res).toEqual({ ok: true, postId: POST_ID });
    expect(f.calls[0]!.form.get("published")).toBe("false");
    expect(f.calls[1]!.form.get("published")).toBe("false");
    expect(Object.fromEntries(f.calls[2]!.form)).toMatchObject({
      message: "hello facebook",
      "attached_media[0]": JSON.stringify({ media_fbid: "PHOTO_1" }),
      "attached_media[1]": JSON.stringify({ media_fbid: "PHOTO_2" }),
    });
  });

  it("never retries publishFeed on network failure and explains to check the Page", async () => {
    const { adapter, f } = setup({
      [`POST /${PAGE}/feed`]: { status: 502, body: {} },
    });
    await expect(publish(adapter, draft([]))).rejects.toMatchObject({
      code: "NETWORK",
      message: expect.stringMatching(/Check the Page before retrying/),
    });
    expect(f.count(`POST /${PAGE}/feed`)).toBe(1);
  });

  it("publishes a feed video via graph-video and normalizes relative permalink", async () => {
    const { adapter, f } = setup({
      [`POST /${PAGE}/videos`]: { body: { id: "999888777" } },
      "GET /999888777": { body: { permalink_url: "/najworks.studio/videos/999888777/" } },
    });
    const res = await publish(adapter, draft([vid()], { options: { title: "Demo Video" } }));
    expect(res).toEqual({
      ok: true,
      postId: "999888777",
      url: "https://www.facebook.com/najworks.studio/videos/999888777/",
    });
    expect(f.calls[0]!.host).toBe("graph-video.facebook.com");
    expect(Object.fromEntries(f.calls[0]!.form)).toMatchObject({
      file_url: "https://cdn.example.com/1.mp4",
      published: "true",
      description: "hello facebook",
      title: "Demo Video",
    });
  });

  it("publishes a Reel: start -> rupload with OAuth & file_url -> poll status -> finish", async () => {
    const { adapter, f, sleep } = setup({
      [`POST /${PAGE}/video_reels`]: [{ body: fixture("facebook", "reel-start") }, { body: { success: true } }],
      "POST /video-upload/v27.0/33333333333333333": { body: { success: true } },
      "GET /33333333333333333": [
        { body: { status: { video_status: "processing", uploading_phase: { status: "in_progress" } } } },
        { body: fixture("facebook", "reel-status-complete") },
        { body: { permalink_url: "https://www.facebook.com/reel/33333333333333333" } },
      ],
    });

    const res = await publish(adapter, draft([vid()], { options: { mode: "reel", share_to_feed: true } }));
    expect(res).toEqual({
      ok: true,
      postId: "33333333333333333",
      url: "https://www.facebook.com/reel/33333333333333333",
    });
    expect(sleep).toHaveBeenCalledTimes(1);

    const uploadCall = f.calls[1]!;
    expect(uploadCall.host).toBe("rupload.facebook.com");
    expect(uploadCall.headers.get("authorization")).toBe("OAuth PAGE_ACCESS_TOKEN");
    expect(uploadCall.headers.get("file_url")).toBe("https://cdn.example.com/1.mp4");

    const finishCall = f.calls[4]!;
    expect(Object.fromEntries(finishCall.form)).toMatchObject({
      upload_phase: "finish",
      video_id: "33333333333333333",
      video_state: "PUBLISHED",
      description: "hello facebook",
      share_to_feed: "true",
    });
  });

  it("aborts Reel publish when upload/processing status reports an error", async () => {
    const { adapter, f } = setup({
      [`POST /${PAGE}/video_reels`]: { body: fixture("facebook", "reel-start") },
      "POST /video-upload/v27.0/33333333333333333": { body: { success: true } },
      "GET /33333333333333333": { body: fixture("facebook", "reel-status-error") },
    });

    await expect(publish(adapter, draft([vid()], { options: { mode: "reel" } }))).rejects.toMatchObject({
      code: "PLATFORM_REJECTED",
      message: expect.stringMatching(/Resolution too low/),
    });
    expect(f.count(`POST /${PAGE}/video_reels`)).toBe(1);
  });

  it("wraps network error on Reel finish without retrying", async () => {
    const { adapter, f } = setup({
      [`POST /${PAGE}/video_reels`]: [{ body: fixture("facebook", "reel-start") }, { status: 503, body: {} }],
      "POST /video-upload/v27.0/33333333333333333": { body: { success: true } },
      "GET /33333333333333333": { body: fixture("facebook", "reel-status-complete") },
    });

    await expect(publish(adapter, draft([vid()], { options: { mode: "reel" } }))).rejects.toMatchObject({
      code: "NETWORK",
      message: expect.stringMatching(/video 33333333333333333/),
    });
    expect(f.count(`POST /${PAGE}/video_reels`)).toBe(2);
  });

  it("deletes a published post via DELETE /{postId} and maps errors", async () => {
    const { adapter, f } = setup({
      [`DELETE /${POST_ID}`]: { body: { success: true } },
    });
    await expect(
      adapter.remove!({ account, postId: POST_ID, accessToken: "PAGE_ACCESS_TOKEN" }),
    ).resolves.toBeUndefined();
    expect(f.calls[0]!.query.get("access_token")).toBe("PAGE_ACCESS_TOKEN");

    const bad = setup({
      [`DELETE /${POST_ID}`]: { status: 403, body: fixture("facebook", "error-permission") },
    });
    await expect(
      bad.adapter.remove!({ account, postId: POST_ID, accessToken: "PAGE_ACCESS_TOKEN" }),
    ).rejects.toMatchObject({ code: "PLATFORM_REJECTED" });
  });
});

describe("facebook read & errors", () => {
  it("reads Page profile stats", async () => {
    const { read } = setup({ [`GET /${PAGE}`]: { body: fixture("facebook", "page") } });
    expect(await read.getProfile(ctx)).toEqual({
      handle: "@najworks.studio",
      name: "Najworks Studio",
      accountType: "Media",
      followers: 420,
    });
  });

  it("lists Page posts", async () => {
    const { read } = setup({ [`GET /${PAGE}/posts`]: { body: fixture("facebook", "posts") } });
    expect(await read.listPosts(ctx, { limit: 10 })).toEqual([
      {
        id: "10000000000000001_99887766554433221",
        mediaType: "photo",
        caption: "Hello Facebook Page",
        permalink: "https://www.facebook.com/najworks.studio/posts/99887766554433221",
        postedAt: "2026-12-10T10:00:00+0000",
        likes: 15,
        comments: 3,
      },
      {
        id: "10000000000000001_99887766554433220",
        mediaType: "status",
        caption: "Plain text update",
        postedAt: "2026-12-09T09:00:00+0000",
      },
    ]);
  });

  it("reads post insights and flattens reaction breakdown", async () => {
    const { read } = setup({ [`GET /${POST_ID}/insights`]: { body: fixture("facebook", "insights") } });
    expect(await read.getPostInsights(ctx, POST_ID)).toEqual([
      { name: "post_media_view", value: 512 },
      { name: "post_total_media_view_unique", value: 410 },
      { name: "post_clicks", value: 34 },
      { name: "post_reactions_by_type_total.like", value: 12 },
      { name: "post_reactions_by_type_total.love", value: 3 },
    ]);
  });

  it("falls back to single-metric insight calls when batch is rejected", async () => {
    const { read } = setup({
      [`GET /${POST_ID}/insights`]: [
        { status: 400, body: fixture("facebook", "error-metric") },
        { body: { data: [{ name: "post_media_view", values: [{ value: 100 }] }] } },
        { status: 400, body: fixture("facebook", "error-metric") },
        { body: { data: [{ name: "post_clicks", values: [{ value: 7 }] }] } },
        { status: 400, body: fixture("facebook", "error-metric") },
      ],
    });
    expect(await read.getPostInsights(ctx, POST_ID)).toEqual([
      { name: "post_media_view", value: 100 },
      { name: "post_clicks", value: 7 },
    ]);
  });

  it("reads Page post retention graph (interval dictionary) and avg watch time", async () => {
    const { read } = setup({
      [`GET /${POST_ID}/insights`]: {
        body: {
          data: [
            { name: "post_video_retention_graph", values: [{ value: { "0": 100, "2": 62.5, "1": 84.1 } }] },
            { name: "post_video_avg_time_watched", values: [{ value: 12400 }] },
          ],
        },
      },
    });
    expect(await read.getVideoRetention!(ctx, POST_ID)).toEqual({
      platform: "facebook",
      postId: POST_ID,
      avgWatchSeconds: 12.4,
      curveSupported: true,
      points: [
        { position: 0, watchPct: 100 },
        { position: 0.5, watchPct: 84.1 },
        { position: 1, watchPct: 62.5 },
      ],
    });
  });

  it("reads direct video/Reel retention graph with video length via video_insights", async () => {
    const VIDEO_ID = "33333333333333333";
    const { read } = setup({
      [`GET /${VIDEO_ID}/video_insights`]: {
        body: {
          data: [
            {
              name: "total_video_retention_graph",
              values: [
                {
                  value: [
                    { id: 0, name: "0. interval", percentageOfAllViews: 100 },
                    { id: 1, name: "1. interval", percentageOfAllViews: 75 },
                    { id: 2, name: "2. interval", percentageOfAllViews: 40 },
                  ],
                },
              ],
            },
            { name: "total_video_avg_time_watched", values: [{ value: 8500 }] },
            { name: "total_video_length", values: [{ value: 20000 }] },
          ],
        },
      },
    });
    expect(await read.getVideoRetention!(ctx, VIDEO_ID)).toEqual({
      platform: "facebook",
      postId: VIDEO_ID,
      durationSeconds: 20,
      avgWatchSeconds: 8.5,
      curveSupported: true,
      points: [
        { position: 0, seconds: 0, watchPct: 100 },
        { position: 0.5, seconds: 10, watchPct: 75 },
        { position: 1, seconds: 20, watchPct: 40 },
      ],
    });
  });

  it("lists comments on a post", async () => {
    const { read } = setup({ [`GET /${POST_ID}/comments`]: { body: fixture("facebook", "comments") } });
    expect(await read.listComments(ctx, POST_ID, { limit: 20 })).toEqual([
      {
        id: "99887766554433221_111111",
        text: "Great post!",
        username: "Reader One",
        timestamp: "2026-12-10T11:00:00+0000",
      },
    ]);
  });

  it("maps token expired (190) and rate limit (32 / 429) errors", async () => {
    const expired = setup({ [`GET /${PAGE}`]: { status: 400, body: fixture("facebook", "error-190") } });
    await expect(expired.read.getProfile(ctx)).rejects.toMatchObject({ code: "AUTH_EXPIRED" });

    const limited = setup({ [`GET /${PAGE}`]: { status: 400, body: fixture("facebook", "error-rate") } });
    await expect(limited.read.getProfile(ctx)).rejects.toMatchObject({ code: "RATE_LIMITED" });

    const http429 = setup({ [`GET /${PAGE}`]: { status: 429, body: {} } });
    await expect(http429.read.getProfile(ctx)).rejects.toMatchObject({ code: "RATE_LIMITED" });
  });

  it("not-configured stub explains missing env vars", async () => {
    await expect(facebookNotConfigured.publish({ account, draft: draft([]), accessToken: "" })).rejects.toBeInstanceOf(
      AppError,
    );
    await expect(facebookNotConfigured.publish({ account, draft: draft([]), accessToken: "" })).rejects.toMatchObject({
      code: "NOT_IMPLEMENTED",
      message: expect.stringMatching(/FACEBOOK_APP_ID/),
    });
  });
});

describe("facebook comments", () => {
  const COMMENT_ID = "10000000000000001_11111122222233333";

  it("posts a top-level comment to /{post-id}/comments", async () => {
    const { adapter, f } = setup({
      [`POST /${POST_ID}/comments`]: { body: fixture("facebook", "comment-created") },
    });
    const res = await adapter.comments!.createComment({
      account,
      postId: POST_ID,
      text: "Great update!",
      accessToken: "PAGE_ACCESS_TOKEN",
    });
    expect(res).toEqual({ id: "10000000000000001_98765432109876543" });
    expect(f.calls).toHaveLength(1);
    expect(f.calls[0]!.form.get("message")).toBe("Great update!");
    expect(f.calls[0]!.form.get("access_token")).toBe("PAGE_ACCESS_TOKEN");
  });

  it("replies to a comment via /{comment-id}/comments", async () => {
    const { adapter, f } = setup({
      [`POST /${COMMENT_ID}/comments`]: { body: fixture("facebook", "comment-created") },
    });
    const res = await adapter.comments!.replyComment({
      account,
      commentId: COMMENT_ID,
      text: "Thanks for commenting!",
      accessToken: "PAGE_ACCESS_TOKEN",
    });
    expect(res).toEqual({ id: "10000000000000001_98765432109876543" });
    expect(f.calls).toHaveLength(1);
    expect(f.calls[0]!.form.get("message")).toBe("Thanks for commenting!");
  });

  it("validates comment text and object ids without calling Meta", async () => {
    const { adapter, f } = setup({});
    const comments = adapter.comments!;
    expect(comments.validate("  ")).toHaveLength(1);
    expect(comments.validate("a".repeat(8001))).toHaveLength(1);
    expect(comments.validate("a".repeat(8000))).toEqual([]);

    for (const bad of ["", "../me", "123/comments", "bad id"]) {
      expect(comments.validatePostId!(bad)).toBeDefined();
      expect(comments.validateCommentId!(bad)).toBeDefined();
      await expect(
        comments.createComment({ account, postId: bad, text: "hi", accessToken: "PAGE_ACCESS_TOKEN" }),
      ).rejects.toMatchObject({ code: "INVALID_INPUT" });
      await expect(
        comments.replyComment({ account, commentId: bad, text: "hi", accessToken: "PAGE_ACCESS_TOKEN" }),
      ).rejects.toMatchObject({ code: "INVALID_INPUT" });
    }
    expect(f.calls).toHaveLength(0);
  });

  it("maps token expired (190), rate limit, and rejected errors", async () => {
    const expired = setup({ [`POST /${POST_ID}/comments`]: { status: 400, body: fixture("facebook", "error-190") } });
    await expect(
      expired.adapter.comments!.createComment({
        account,
        postId: POST_ID,
        text: "hi",
        accessToken: "PAGE_ACCESS_TOKEN",
      }),
    ).rejects.toMatchObject({ code: "AUTH_EXPIRED" });

    const limited = setup({
      [`POST /${COMMENT_ID}/comments`]: { status: 400, body: fixture("facebook", "error-rate") },
    });
    await expect(
      limited.adapter.comments!.replyComment({
        account,
        commentId: COMMENT_ID,
        text: "hi",
        accessToken: "PAGE_ACCESS_TOKEN",
      }),
    ).rejects.toMatchObject({ code: "RATE_LIMITED" });

    const rejected = setup({
      [`POST /${POST_ID}/comments`]: { status: 400, body: { error: { code: 200, message: "Permission denied" } } },
    });
    await expect(
      rejected.adapter.comments!.createComment({
        account,
        postId: POST_ID,
        text: "hi",
        accessToken: "PAGE_ACCESS_TOKEN",
      }),
    ).rejects.toMatchObject({ code: "PLATFORM_REJECTED" });
  });

  it("never retries a failed POST and warns to check the Page on network error", async () => {
    const failing = vi.fn(() => Promise.reject(new Error("socket hang up")));
    const adapter = createFacebookAdapter({ ...cfg, fetch: failing });
    await expect(
      adapter.comments!.createComment({ account, postId: POST_ID, text: "hi", accessToken: "PAGE_ACCESS_TOKEN" }),
    ).rejects.toMatchObject({ code: "NETWORK", message: expect.stringMatching(/Check the Page before retrying/) });
    expect(failing).toHaveBeenCalledTimes(1);

    const failingReply = vi.fn(() => Promise.reject(new Error("timeout")));
    const replyAdapter = createFacebookAdapter({ ...cfg, fetch: failingReply });
    await expect(
      replyAdapter.comments!.replyComment({
        account,
        commentId: COMMENT_ID,
        text: "hi",
        accessToken: "PAGE_ACCESS_TOKEN",
      }),
    ).rejects.toMatchObject({ code: "NETWORK", message: expect.stringMatching(/Check the Page before retrying/) });
    expect(failingReply).toHaveBeenCalledTimes(1);
  });
});
