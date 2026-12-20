import { describe, expect, it, vi } from "vitest";
import { AppError } from "../../src/core/errors.js";
import type { FetchedMedia } from "../../src/core/media-download.js";
import type { Account, Draft } from "../../src/domain/types.js";
import { createTiktokAdapter } from "../../src/platforms/tiktok/index.js";
import { computeChunks, DEFAULT_CHUNK_SIZE } from "../../src/platforms/tiktok/publish.js";
import { validateTiktok } from "../../src/platforms/tiktok/validate.js";
import { fakeFetch, fixture } from "../helpers/fake-fetch.js";

const cfg = {
  clientKey: "TKEY",
  clientSecret: "TSECRET",
  redirectUri: "https://social.example.com/oauth/tiktok/callback",
};
const account: Account = {
  id: "a1",
  platform: "tiktok",
  handle: "@najtiktok",
  externalId: "tt-open-123",
  expiresAt: null,
  meta: {},
  createdAt: 0,
};
const ctx = { account, accessToken: "TOKEN" };
const vid = { url: "https://cdn.example.com/v.mp4", type: "video" as const };
const draft = (extra: Partial<Draft> = {}): Draft => ({
  id: "d1",
  accountIds: ["a1"],
  caption: "Hello TikTok #test",
  media: [vid],
  options: {},
  scheduledAt: null,
  status: "draft",
  results: {},
  createdAt: 0,
  updatedAt: 0,
  ...extra,
});
const media: FetchedMedia = {
  blob: new Blob(["0123456789"], { type: "video/mp4" }),
  size: 10,
  contentType: "video/mp4",
};
const fastTuning = { sleep: () => Promise.resolve(), pollIntervalMs: 0, pollMaxAttempts: 3 };

function setup(routes: Parameters<typeof fakeFetch>[0], download = vi.fn(() => Promise.resolve(media))) {
  const f = fakeFetch(routes);
  const adapter = createTiktokAdapter({ ...cfg, fetch: f.fetch, download, tuning: fastTuning });
  return { f, adapter, download, read: adapter.read!, auth: adapter.auth! };
}

describe("tiktok OAuth", () => {
  it("builds the authorize URL with client_key, comma-separated scopes and state", () => {
    const raw = setup({}).auth.authorizeUrl("STATE");
    const url = new URL(raw);
    expect(url.origin + url.pathname).toBe("https://www.tiktok.com/v2/auth/authorize/");
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      client_key: "TKEY",
      redirect_uri: cfg.redirectUri,
      response_type: "code",
      state: "STATE",
    });
    expect(url.searchParams.get("scope")).toBe(
      "user.info.basic,user.info.profile,user.info.stats,video.list,video.publish,video.upload",
    );
  });

  it("is refreshed on demand only (to avoid concurrent refresh-token rotation races)", () => {
    const { auth } = setup({});
    expect(auth.proactiveRefreshSeconds).toBe(0);
    expect(auth.requiresRefreshToken).toBe(true);
  });

  it("exchanges the code and fetches user info", async () => {
    const { f, auth } = setup({
      "POST /v2/oauth/token/": { body: fixture("tiktok", "token") },
      "GET /v2/user/info/": { body: fixture("tiktok", "user-info") },
    });
    const acc = await auth.completeAuthorization("CODE");
    expect(acc).toMatchObject({
      externalId: "tt-open-123",
      handle: "@najtiktok",
      accessToken: "TIKTOK_ACCESS",
      refreshToken: "TIKTOK_REFRESH_1",
    });
    expect(acc.expiresAt).toBeGreaterThan(Date.now() / 1000);
    expect(f.calls[0]!.form.get("client_key")).toBe("TKEY");
    expect(f.calls[0]!.form.get("grant_type")).toBe("authorization_code");
    expect(f.calls[0]!.form.get("code")).toBe("CODE");
    expect(f.calls[1]!.headers.get("authorization")).toBe("Bearer TIKTOK_ACCESS");
  });

  it("refuses a connection without a refresh token", async () => {
    const { auth } = setup({ "POST /v2/oauth/token/": { body: fixture("tiktok", "token-no-refresh") } });
    await expect(auth.completeAuthorization("CODE")).rejects.toMatchObject({
      code: "PLATFORM_REJECTED",
      message: expect.stringContaining("refresh token"),
    });
  });

  it("refreshes and returns the rotated refresh token", async () => {
    const { f, auth } = setup({ "POST /v2/oauth/token/": { body: fixture("tiktok", "token-refreshed") } });
    const r = await auth.refresh({ accessToken: "OLD", refreshToken: "TIKTOK_REFRESH_1" });
    expect(r.accessToken).toBe("TIKTOK_ACCESS_2");
    expect(r.refreshToken).toBe("TIKTOK_REFRESH_2");
    expect(f.calls[0]!.form.get("grant_type")).toBe("refresh_token");
    expect(f.calls[0]!.form.get("refresh_token")).toBe("TIKTOK_REFRESH_1");
  });

  it("maps invalid_grant OAuth errors to AUTH_EXPIRED", async () => {
    const { auth } = setup({
      "POST /v2/oauth/token/": { status: 400, body: fixture("tiktok", "error-oauth-invalid-grant") },
    });
    await expect(auth.refresh({ accessToken: "x", refreshToken: "R" })).rejects.toMatchObject({ code: "AUTH_EXPIRED" });
  });

  it("asks to reconnect when no refresh token is stored", async () => {
    await expect(setup({}).auth.refresh({ accessToken: "x" })).rejects.toMatchObject({ code: "AUTH_EXPIRED" });
  });
});

describe("tiktok validation", () => {
  it("accepts a valid draft", () => expect(validateTiktok(draft())).toEqual([]));

  it("needs exactly one video with an https URL", () => {
    expect(validateTiktok(draft({ media: [] }))).toContainEqual(expect.stringContaining("exactly one video"));
    expect(validateTiktok(draft({ media: [{ url: "https://x/a.jpg", type: "image" }] }))).toEqual([]);
    expect(validateTiktok(draft({ media: [vid, { url: "https://x/a.jpg", type: "image" }] }))).toContainEqual(
      expect.stringContaining("exactly one video"),
    );
    expect(validateTiktok(draft({ media: [{ url: "https://x/a.pdf", type: "document" }] }))).toContainEqual(
      expect.stringContaining("document"),
    );
    expect(validateTiktok(draft({ media: [vid, vid] }))).toContainEqual(expect.stringContaining("exactly one video"));
    expect(validateTiktok(draft({ media: [{ url: "http://x/v.mp4", type: "video" }] }))).toContainEqual(
      expect.stringContaining("https"),
    );
  });

  it("limits caption to 2200 characters", () => {
    expect(validateTiktok(draft({ caption: "x".repeat(2200) }))).toEqual([]);
    expect(validateTiktok(draft({ caption: "x".repeat(2201) }))).toContainEqual(expect.stringContaining("2200"));
  });

  it("validates mode, privacy, and boolean interaction flags", () => {
    expect(validateTiktok(draft({ options: { mode: "inbox" } }))).toEqual([]);
    expect(validateTiktok(draft({ options: { mode: "bad" } }))).toContainEqual(expect.stringContaining("options.mode"));
    expect(validateTiktok(draft({ options: { privacy: "PUBLIC_TO_EVERYONE" } }))).toEqual([]);
    expect(validateTiktok(draft({ options: { privacy: "WORLD" } }))).toContainEqual(
      expect.stringContaining("options.privacy"),
    );
    expect(
      validateTiktok(draft({ options: { disable_comment: true, disable_duet: false, disable_stitch: true } })),
    ).toEqual([]);
    expect(validateTiktok(draft({ options: { disable_comment: "yes" } }))).toContainEqual(
      expect.stringContaining("options.disable_comment"),
    );
    expect(validateTiktok(draft({ options: { disable_duet: 1 } }))).toContainEqual(
      expect.stringContaining("options.disable_duet"),
    );
    expect(validateTiktok(draft({ options: { disable_stitch: null } }))).toContainEqual(
      expect.stringContaining("options.disable_stitch"),
    );
  });
});

describe("tiktok chunking", () => {
  it("uses 1 chunk for small and medium videos up to 64 MB", () => {
    expect(computeChunks(1024)).toEqual({
      chunkSize: 1024,
      totalChunkCount: 1,
      ranges: [{ start: 0, end: 1023 }],
    });
    const sixtyFourMb = 64 * 1024 * 1024;
    expect(computeChunks(sixtyFourMb)).toEqual({
      chunkSize: sixtyFourMb,
      totalChunkCount: 1,
      ranges: [{ start: 0, end: sixtyFourMb - 1 }],
    });
  });

  it("splits videos over 64 MB into 10 MB chunks with trailing bytes in the final chunk", () => {
    const seventyFiveMb = 75 * 1024 * 1024;
    const plan = computeChunks(seventyFiveMb);
    expect(plan.chunkSize).toBe(DEFAULT_CHUNK_SIZE);
    expect(plan.totalChunkCount).toBe(7);
    expect(plan.ranges).toHaveLength(7);
    expect(plan.ranges[0]).toEqual({ start: 0, end: DEFAULT_CHUNK_SIZE - 1 });
    expect(plan.ranges[5]).toEqual({ start: 5 * DEFAULT_CHUNK_SIZE, end: 6 * DEFAULT_CHUNK_SIZE - 1 });
    expect(plan.ranges[6]).toEqual({ start: 6 * DEFAULT_CHUNK_SIZE, end: seventyFiveMb - 1 });
  });

  it("rejects empty files", () => {
    expect(() => computeChunks(0)).toThrow(AppError);
  });
});

describe("tiktok publish", () => {
  const directRoutes = () => ({
    "POST /v2/post/publish/creator_info/query/": { body: fixture("tiktok", "creator-info") },
    "POST /v2/post/publish/video/init/": { body: fixture("tiktok", "publish-init") },
    "PUT /video/": { status: 201 },
    "POST /v2/post/publish/status/fetch/": { body: fixture("tiktok", "publish-status-complete") },
  });
  const publish = (a: ReturnType<typeof setup>["adapter"], d = draft()) =>
    a.publish({ account, draft: d, accessToken: "TOKEN" });

  it("queries creator_info, initializes direct post, uploads chunks with Content-Range, and polls status", async () => {
    const { f, adapter, download } = setup({
      ...directRoutes(),
      "POST /v2/post/publish/status/fetch/": [
        { body: { data: { status: "PROCESSING_UPLOAD" }, error: { code: "ok" } } },
        { body: fixture("tiktok", "publish-status-complete") },
      ],
    });
    const res = await publish(adapter, draft({ options: { privacy: "PUBLIC_TO_EVERYONE", disable_duet: true } }));
    expect(res).toEqual({ ok: true, postId: "7300000000000000999" });
    expect(download).toHaveBeenCalledWith(vid.url, expect.objectContaining({ maxBytes: expect.any(Number) }));
    expect(f.calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      "POST /v2/post/publish/creator_info/query/",
      "POST /v2/post/publish/video/init/",
      "PUT /video/",
      "POST /v2/post/publish/status/fetch/",
      "POST /v2/post/publish/status/fetch/",
    ]);
    expect(f.calls[1]!.json).toEqual({
      post_info: { privacy_level: "PUBLIC_TO_EVERYONE", title: "Hello TikTok #test", disable_duet: true },
      source_info: { source: "FILE_UPLOAD", video_size: 10, chunk_size: 10, total_chunk_count: 1 },
    });
    const put = f.calls[2]!;
    expect(put.headers.get("content-range")).toBe("bytes 0-9/10");
    expect(put.headers.get("authorization")).toBeNull();
    expect(put.blobSize).toBe(10);
  });

  it("rejects privacy levels not allowed by creator_info before calling init or uploading", async () => {
    const { f, adapter } = setup(directRoutes());
    await expect(publish(adapter, draft({ options: { privacy: "FOLLOWER_OF_CREATOR" } }))).rejects.toMatchObject({
      code: "PLATFORM_REJECTED",
      message: expect.stringContaining("FOLLOWER_OF_CREATOR"),
    });
    expect(f.calls.map((c) => c.path)).toEqual(["/v2/post/publish/creator_info/query/"]);
  });

  it("supports inbox mode without querying creator_info", async () => {
    const { f, adapter } = setup({
      "POST /v2/post/publish/inbox/video/init/": { body: fixture("tiktok", "publish-init") },
      "PUT /video/": { status: 201 },
      "POST /v2/post/publish/status/fetch/": { body: fixture("tiktok", "publish-status-inbox") },
    });
    const res = await publish(adapter, draft({ options: { mode: "inbox" } }));
    expect(res).toEqual({ ok: true, postId: "v_pub_file~v2.123456789" });
    expect(f.calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      "POST /v2/post/publish/inbox/video/init/",
      "PUT /video/",
      "POST /v2/post/publish/status/fetch/",
    ]);
  });

  it("reports FAILED status with fail_reason", async () => {
    const { adapter } = setup({
      ...directRoutes(),
      "POST /v2/post/publish/status/fetch/": { body: fixture("tiktok", "publish-status-failed") },
    });
    await expect(publish(adapter)).rejects.toMatchObject({
      code: "PLATFORM_REJECTED",
      message: expect.stringContaining("file_format_check_failed"),
    });
  });

  it("reports NETWORK with publish_id when status polling times out", async () => {
    const { adapter } = setup({
      ...directRoutes(),
      "POST /v2/post/publish/status/fetch/": { body: { data: { status: "PROCESSING_UPLOAD" }, error: { code: "ok" } } },
    });
    await expect(publish(adapter)).rejects.toMatchObject({
      code: "NETWORK",
      message: expect.stringContaining("v_pub_file~v2.123456789"),
    });
  });

  it("never retries binary PUT when connection drops and reports publish_id", async () => {
    const r = directRoutes();
    const f = fakeFetch({
      "POST /v2/post/publish/creator_info/query/": r["POST /v2/post/publish/creator_info/query/"],
      "POST /v2/post/publish/video/init/": r["POST /v2/post/publish/video/init/"],
    });
    const failing = vi.fn((input: string | URL | Request, init?: RequestInit) =>
      init?.method === "PUT" ? Promise.reject(new TypeError("fetch failed")) : f.fetch(input, init),
    );
    const adapter = createTiktokAdapter({
      ...cfg,
      fetch: failing,
      download: () => Promise.resolve(media),
      tuning: fastTuning,
    });
    await expect(publish(adapter)).rejects.toMatchObject({
      code: "NETWORK",
      message: expect.stringContaining("v_pub_file~v2.123456789"),
    });
    expect(failing.mock.calls.filter(([, i]) => i?.method === "PUT")).toHaveLength(1);
  });

  it("refuses a URL that is not a video without calling TikTok", async () => {
    const { f, adapter } = setup(
      directRoutes(),
      vi.fn(() => Promise.resolve({ ...media, contentType: "text/html" })),
    );
    await expect(publish(adapter)).rejects.toMatchObject({ code: "INVALID_INPUT" });
    expect(f.calls).toHaveLength(0);
  });

  it("maps unaudited app errors, 401, 429, and HTTP 200 error envelopes", async () => {
    const run = (status: number, body: unknown) =>
      publish(
        setup({
          ...directRoutes(),
          "POST /v2/post/publish/video/init/": { status, body },
        }).adapter,
      );
    await expect(run(403, fixture("tiktok", "error-unaudited"))).rejects.toMatchObject({
      code: "PLATFORM_REJECTED",
      message: expect.stringContaining("SELF_ONLY"),
    });
    await expect(run(401, fixture("tiktok", "error-token-invalid"))).rejects.toMatchObject({ code: "AUTH_EXPIRED" });
    await expect(run(429, fixture("tiktok", "error-rate-limit"))).rejects.toMatchObject({ code: "RATE_LIMITED" });
    await expect(run(200, fixture("tiktok", "error-rate-limit"))).rejects.toMatchObject({ code: "RATE_LIMITED" });
  });
});

describe("tiktok read & remove", () => {
  it("reads profile stats", async () => {
    const { read } = setup({ "GET /v2/user/info/": { body: fixture("tiktok", "user-info") } });
    expect(await read.getProfile(ctx)).toEqual({
      handle: "@najtiktok",
      name: "Naj TikTok",
      followers: 1200,
      following: 45,
      mediaCount: 18,
      totalLikes: 9400,
    });
  });

  it("lists videos across paginated cursor responses", async () => {
    const page1 = {
      data: {
        videos: [{ id: "v1", title: "One", create_time: 1700000000, like_count: 10, comment_count: 2 }],
        cursor: 1700000000000,
        has_more: true,
      },
      error: { code: "ok" },
    };
    const { read, f } = setup({
      "POST /v2/video/list/": [{ body: page1 }, { body: fixture("tiktok", "video-list") }],
    });
    const posts = await read.listPosts(ctx, { limit: 25 });
    expect(posts).toHaveLength(3);
    expect(posts[0]).toEqual({
      id: "v1",
      mediaType: "VIDEO",
      caption: "One",
      postedAt: "2023-11-14T22:13:20.000Z",
      likes: 10,
      comments: 2,
    });
    expect(posts[1]!.caption).toBe("First TikTok caption");
    expect(f.calls[0]!.json).toEqual({ max_count: 20 });
    expect(f.calls[1]!.json).toEqual({ max_count: 20, cursor: 1700000000000 });
  });

  it("returns post insights and reports NOT_FOUND when empty", async () => {
    const { read } = setup({ "POST /v2/video/query/": { body: fixture("tiktok", "video-query") } });
    expect(await read.getPostInsights(ctx, "7300000000000000001")).toEqual([
      { name: "views", value: 1500 },
      { name: "likes", value: 42 },
      { name: "comments", value: 5 },
      { name: "shares", value: 3 },
    ]);

    const empty = setup({ "POST /v2/video/query/": { body: { data: { videos: [] }, error: { code: "ok" } } } });
    await expect(empty.read.getPostInsights(ctx, "missing")).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("marks listComments as NOT_IMPLEMENTED and has no remove capability", async () => {
    const { adapter, read } = setup({});
    await expect(read.listComments(ctx, "v1", { limit: 10 })).rejects.toMatchObject({ code: "NOT_IMPLEMENTED" });
    expect(adapter.remove).toBeUndefined();
  });

  it("supports photo carousel publishing, rejects PNG photo URLs, and tracks refreshExpiresAt/totalLikes", async () => {
    const { validateTiktok } = await import("../../src/platforms/tiktok/validate.js");
    expect(
      validateTiktok(draft({ media: [{ url: "https://cdn.example.com/1.png", type: "image" }] })).join(" "),
    ).toMatch(/PNG/);
    expect(
      validateTiktok(
        draft({ media: [{ url: "https://cdn.example.com/1.jpg", type: "image" }], options: { photo_cover_index: 0 } }),
      ),
    ).toEqual([]);

    const { f, adapter, auth, read } = setup({
      "POST /v2/oauth/token/": {
        body: { access_token: "A", expires_in: 86400, open_id: "u1", refresh_token: "R", refresh_expires_in: 31536000 },
      },
      "GET /v2/user/info/": {
        body: {
          data: { user: { open_id: "u1", username: "tok", likes_count: 999, follower_count: 10 } },
          error: { code: "ok" },
        },
      },
      "POST /v2/post/publish/creator_info/query/": { body: fixture("tiktok", "creator-info") },
      "POST /v2/post/publish/content/init/": { body: { data: { publish_id: "pub-photo-1" }, error: { code: "ok" } } },
      "POST /v2/post/publish/status/fetch/": { body: fixture("tiktok", "publish-status-complete") },
    });
    const connected = await auth.completeAuthorization("CODE");
    expect(connected.refreshExpiresAt).toBeGreaterThan(Date.now() / 1000 + 30_000_000);
    expect(await read.getProfile(ctx)).toMatchObject({ totalLikes: 999 });

    const res = await adapter.publish({
      account,
      accessToken: "TOK",
      draft: draft({
        media: [{ url: "https://cdn.example.com/1.jpg", type: "image" }],
        options: { privacy: "SELF_ONLY", auto_add_music: true, photo_cover_index: 0 },
      }),
    });
    expect(res.ok).toBe(true);
    expect(f.calls.find((c) => c.path === "/v2/post/publish/content/init/")?.json).toMatchObject({
      media_type: "PHOTO",
      post_mode: "DIRECT_POST",
      source_info: { source: "PULL_FROM_URL", photo_images: ["https://cdn.example.com/1.jpg"], photo_cover_index: 0 },
    });
  });
});
