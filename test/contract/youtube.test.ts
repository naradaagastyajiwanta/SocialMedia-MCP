import { describe, expect, it, vi } from "vitest";
import { AppError } from "../../src/core/errors.js";
import type { FetchedMedia } from "../../src/core/media-download.js";
import type { Account, Draft } from "../../src/domain/types.js";
import { createYoutubeAdapter } from "../../src/platforms/youtube/index.js";
import { validateYoutube, youtubeMetadata } from "../../src/platforms/youtube/validate.js";
import { fakeFetch, fixture } from "../helpers/fake-fetch.js";

const cfg = {
  clientId: "CID",
  clientSecret: "CSECRET",
  redirectUri: "https://social.example.com/oauth/youtube/callback",
};
const account: Account = {
  id: "a1",
  platform: "youtube",
  handle: "@najchannel",
  externalId: "UCabc123",
  expiresAt: null,
  meta: {},
  createdAt: 0,
};
const ctx = { account, accessToken: "TOKEN" };
const vid = { url: "https://cdn.example.com/v.mp4", type: "video" as const };
const draft = (extra: Partial<Draft> = {}): Draft => ({
  id: "d1",
  accountIds: ["a1"],
  caption: "My video\nlong description",
  media: [vid],
  options: { made_for_kids: false },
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

function setup(routes: Parameters<typeof fakeFetch>[0], download = vi.fn(() => Promise.resolve(media))) {
  const f = fakeFetch(routes);
  const adapter = createYoutubeAdapter({ ...cfg, fetch: f.fetch, download });
  return { f, adapter, download, read: adapter.read!, auth: adapter.auth! };
}
const UPLOAD_SESSION = "https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&upload_id=SESSION";

describe("youtube OAuth", () => {
  it("asks for offline access with consent and both scopes", () => {
    const raw = setup({}).auth.authorizeUrl("STATE");
    expect(raw).not.toContain("+");
    expect(raw).toContain("youtube.upload%20https%3A%2F%2Fwww.googleapis.com%2Fauth%2Fyoutube.readonly");
    const url = new URL(raw);
    expect(url.origin + url.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      client_id: "CID",
      state: "STATE",
      access_type: "offline",
      prompt: "consent",
      response_type: "code",
    });
    expect(url.searchParams.get("scope")).toContain("youtube.upload");
    expect(url.searchParams.get("scope")).toContain("youtube.readonly");
    expect(url.searchParams.get("scope")).toContain("youtube.force-ssl");
  });

  it("is refreshed on demand, never in the background", () => {
    const { auth } = setup({});
    expect(auth.proactiveRefreshSeconds).toBe(0);
    expect(auth.requiresRefreshToken).toBe(true);
  });

  it("exchanges the code and stores the refresh token and channel", async () => {
    const { f, auth } = setup({
      "POST /token": { body: fixture("youtube", "token") },
      "GET /youtube/v3/channels": { body: fixture("youtube", "channel") },
    });
    const acc = await auth.completeAuthorization("CODE");
    expect(acc).toMatchObject({
      externalId: "UCabc123",
      handle: "@najchannel",
      accessToken: "GOOGLE_ACCESS",
      refreshToken: "GOOGLE_REFRESH",
    });
    expect(acc.expiresAt).toBeGreaterThan(Date.now() / 1000);
    expect(f.calls[0]!.form.get("grant_type")).toBe("authorization_code");
    expect(f.calls[0]!.form.get("code")).toBe("CODE");
    expect(f.calls[1]!.headers.get("authorization")).toBe("Bearer GOOGLE_ACCESS");
  });

  it("refuses a connection without a refresh token (it could not be renewed after an hour)", async () => {
    const { auth } = setup({ "POST /token": { body: fixture("youtube", "token-refreshed") } });
    await expect(auth.completeAuthorization("CODE")).rejects.toMatchObject({
      code: "PLATFORM_REJECTED",
      message: expect.stringContaining("refresh token"),
    });
  });

  it("refuses a Google account that has no channel", async () => {
    const { auth } = setup({
      "POST /token": { body: fixture("youtube", "token") },
      "GET /youtube/v3/channels": { body: fixture("youtube", "channel-empty") },
    });
    await expect(auth.completeAuthorization("CODE")).rejects.toMatchObject({
      message: expect.stringContaining("no YouTube channel"),
    });
  });

  it("refreshes with the refresh token and keeps it (Google does not rotate it)", async () => {
    const { f, auth } = setup({ "POST /token": { body: fixture("youtube", "token-refreshed") } });
    const r = await auth.refresh({ accessToken: "OLD", refreshToken: "GOOGLE_REFRESH" });
    expect(r.accessToken).toBe("GOOGLE_ACCESS_2");
    expect(r.refreshToken).toBeUndefined();
    expect(f.calls[0]!.form.get("refresh_token")).toBe("GOOGLE_REFRESH");
    expect(f.calls[0]!.form.get("grant_type")).toBe("refresh_token");
  });

  it("asks to reconnect when Google says the grant is gone", async () => {
    const { auth } = setup({ "POST /token": { status: 400, body: fixture("youtube", "error-invalid-grant") } });
    await expect(auth.refresh({ accessToken: "x", refreshToken: "R" })).rejects.toMatchObject({ code: "AUTH_EXPIRED" });
  });

  it("asks to reconnect when no refresh token is stored", async () => {
    await expect(setup({}).auth.refresh({ accessToken: "x" })).rejects.toMatchObject({ code: "AUTH_EXPIRED" });
  });
});

describe("youtube validation", () => {
  const content = (o: Partial<Draft> = {}) => draft(o);
  it("accepts a complete draft", () => expect(validateYoutube(content())).toEqual([]));
  it("needs exactly one video", () => {
    expect(validateYoutube(content({ media: [] }))).toContainEqual(expect.stringContaining("exactly one video"));
    expect(validateYoutube(content({ media: [{ url: "https://x/a.jpg", type: "image" }] }))).toContainEqual(
      expect.stringContaining("exactly one video"),
    );
    expect(validateYoutube(content({ media: [vid, vid] }))).toContainEqual(
      expect.stringContaining("exactly one video"),
    );
  });
  it("requires the made-for-kids declaration", () => {
    expect(validateYoutube(content({ options: {} }))).toContainEqual(expect.stringContaining("made_for_kids"));
  });
  it("limits the title to 100 characters and forbids angle brackets", () => {
    expect(validateYoutube(content({ caption: "x".repeat(101) }))).toContainEqual(expect.stringContaining("101"));
    expect(validateYoutube(content({ caption: "x".repeat(100) }))).toEqual([]);
    expect(validateYoutube(content({ options: { made_for_kids: false, title: "a<b" } }))).toContainEqual(
      expect.stringContaining("< or >"),
    );
  });
  it("requires a title", () => {
    expect(validateYoutube(content({ caption: "" }))).toContainEqual(expect.stringContaining("title is required"));
  });
  it("limits the description to 5000 bytes (counting bytes, not characters)", () => {
    expect(validateYoutube(content({ caption: "t\n" + "a".repeat(4990) }))).toEqual([]);
    expect(validateYoutube(content({ caption: "t\n" + "é".repeat(2600) }))).toContainEqual(
      expect.stringContaining("5000 bytes"),
    );
  });
  it("rejects an unknown privacy value and a non-http(s) URL", () => {
    expect(validateYoutube(content({ options: { made_for_kids: true, privacy: "secret" } }))).toContainEqual(
      expect.stringContaining("privacy"),
    );
    expect(validateYoutube(content({ media: [{ url: "http://x/v.mp4", type: "video" }] }))).toContainEqual(
      expect.stringContaining("https"),
    );
  });
  it("validates tags", () => {
    expect(validateYoutube(content({ options: { made_for_kids: false, tags: "a,b" } }))).toContainEqual(
      expect.stringContaining("list of strings"),
    );
    expect(validateYoutube(content({ options: { made_for_kids: false, tags: ["x".repeat(501)] } }))).toContainEqual(
      expect.stringContaining("500"),
    );
  });
});

describe("youtube metadata", () => {
  it("defaults to PRIVATE (the API default would be public)", () => {
    expect(youtubeMetadata(draft()).status.privacyStatus).toBe("private");
  });
  it("uses the first caption line as title and the whole caption as description", () => {
    const m = youtubeMetadata(draft());
    expect(m.snippet).toMatchObject({ title: "My video", description: "My video\nlong description", categoryId: "22" });
  });
  it("honours options", () => {
    const m = youtubeMetadata(
      draft({ options: { made_for_kids: true, privacy: "unlisted", title: "Custom", tags: ["a"], category_id: "10" } }),
    );
    expect(m).toEqual({
      snippet: { title: "Custom", description: "My video\nlong description", categoryId: "10", tags: ["a"] },
      status: { privacyStatus: "unlisted", selfDeclaredMadeForKids: true },
    });
  });
});

describe("youtube publish", () => {
  const routes = () => ({
    "POST /upload/youtube/v3/videos": { headers: { location: UPLOAD_SESSION } },
    "PUT /upload/youtube/v3/videos": { body: fixture("youtube", "upload-ok") },
  });
  const publish = (a: ReturnType<typeof setup>["adapter"], d = draft()) =>
    a.publish({ account, draft: d, accessToken: "TOKEN" });

  it("downloads, opens a resumable session, uploads the bytes, returns the video", async () => {
    const { f, adapter, download } = setup(routes());
    const r = await publish(adapter);
    expect(r).toEqual({ ok: true, postId: "NEWVID1", url: "https://youtu.be/NEWVID1" });
    expect(download).toHaveBeenCalledWith(
      "https://cdn.example.com/v.mp4",
      expect.objectContaining({ maxBytes: expect.any(Number) }),
    );
    const [start, send] = f.calls;
    expect(start!.query.get("uploadType")).toBe("resumable");
    expect(start!.headers.get("x-upload-content-length")).toBe("10");
    expect(start!.headers.get("authorization")).toBe("Bearer TOKEN");
    expect(start!.json).toMatchObject({ status: { privacyStatus: "private", selfDeclaredMadeForKids: false } });
    expect(send!.query.get("upload_id")).toBe("SESSION");
    expect(send!.blobSize).toBe(10);
  });

  it("uploads exactly once", async () => {
    const { f, adapter } = setup(routes());
    await publish(adapter);
    expect(f.calls.filter((c) => c.method === "PUT")).toHaveLength(1);
  });

  it("never retries the upload after a server error, and reports the platform's reason", async () => {
    const r = routes();
    const { f, adapter } = setup({
      ...r,
      "PUT /upload/youtube/v3/videos": { status: 503, body: { error: { code: 503, message: "backend" } } },
    });
    await expect(publish(adapter)).rejects.toBeInstanceOf(AppError);
    expect(f.calls.filter((c) => c.method === "PUT")).toHaveLength(1);
  });

  it("reports an exhausted quota as RATE_LIMITED", async () => {
    const { adapter } = setup({
      "POST /upload/youtube/v3/videos": { status: 403, body: fixture("youtube", "error-quota") },
    });
    await expect(publish(adapter)).rejects.toMatchObject({
      code: "RATE_LIMITED",
      message: expect.stringContaining("midnight Pacific"),
    });
  });

  it("says the outcome is unknown when the connection drops during the upload (no second video)", async () => {
    const r = routes();
    const f = fakeFetch({ "POST /upload/youtube/v3/videos": r["POST /upload/youtube/v3/videos"] });
    const failing = vi.fn((input: string | URL | Request, init?: RequestInit) =>
      init?.method === "PUT" ? Promise.reject(new TypeError("fetch failed")) : f.fetch(input, init),
    );
    const adapter = createYoutubeAdapter({
      ...cfg,
      fetch: failing,
      download: () => Promise.resolve(media),
    });
    await expect(publish(adapter)).rejects.toMatchObject({
      code: "NETWORK",
      message: expect.stringContaining("YouTube Studio"),
    });
    expect(failing.mock.calls.filter(([, i]) => i?.method === "PUT")).toHaveLength(1);
  });

  it("does not start an upload when the URL does not return a video", async () => {
    const { f, adapter } = setup(
      routes(),
      vi.fn(() => Promise.resolve({ ...media, contentType: "text/html" })),
    );
    await expect(publish(adapter)).rejects.toMatchObject({ code: "INVALID_INPUT" });
    expect(f.calls).toHaveLength(0);
  });

  it("does not contact YouTube when the download fails", async () => {
    const { f, adapter } = setup(
      routes(),
      vi.fn(() => Promise.reject(new AppError("INVALID_INPUT", "blocked"))),
    );
    await expect(publish(adapter)).rejects.toMatchObject({ message: "blocked" });
    expect(f.calls).toHaveLength(0);
  });

  it("fails when YouTube gives no session URL", async () => {
    const { adapter } = setup({ "POST /upload/youtube/v3/videos": { body: {} } });
    await expect(publish(adapter)).rejects.toMatchObject({ message: expect.stringContaining("session URL") });
  });

  it("maps a 401 to AUTH_EXPIRED and a permission error to a reconnect hint", async () => {
    await expect(
      publish(
        setup({ "POST /upload/youtube/v3/videos": { status: 401, body: { error: { code: 401, message: "bad" } } } })
          .adapter,
      ),
    ).rejects.toMatchObject({ code: "AUTH_EXPIRED" });
    await expect(
      publish(
        setup({ "POST /upload/youtube/v3/videos": { status: 403, body: fixture("youtube", "error-permission") } })
          .adapter,
      ),
    ).rejects.toMatchObject({ message: expect.stringContaining("reconnect") });
  });
});

describe("youtube read", () => {
  const readRoutes = {
    "GET /youtube/v3/channels": { body: fixture("youtube", "channel") },
    "GET /youtube/v3/playlistItems": { body: fixture("youtube", "playlist-items") },
    "GET /youtube/v3/videos": { body: fixture("youtube", "videos") },
    "GET /youtube/v3/commentThreads": { body: fixture("youtube", "comments") },
  };

  it("reads the channel profile (counts arrive as strings)", async () => {
    const { read } = setup(readRoutes);
    expect(await read.getProfile(ctx)).toEqual({
      handle: "@najchannel",
      name: "Naj Channel",
      followers: 321,
      mediaCount: 12,
    });
  });

  it("lists uploads with their statistics", async () => {
    const { read, f } = setup(readRoutes);
    const posts = await read.listPosts(ctx, { limit: 5 });
    expect(posts).toEqual([
      {
        id: "vid1",
        mediaType: "VIDEO",
        permalink: "https://www.youtube.com/watch?v=vid1",
        caption: "First",
        postedAt: "2026-12-01T10:00:00Z",
        likes: 9,
        comments: 2,
      },
      {
        id: "vid2",
        mediaType: "VIDEO",
        permalink: "https://www.youtube.com/watch?v=vid2",
        caption: "Second",
        postedAt: "2026-11-01T10:00:00Z",
      },
    ]);
    expect(f.calls.find((c) => c.path.endsWith("/playlistItems"))!.query.get("playlistId")).toBe("UUabc123");
    expect(f.calls.find((c) => c.path.endsWith("/videos"))!.query.get("id")).toBe("vid1,vid2");
  });

  it("returns no posts for a channel without uploads (and skips the videos call)", async () => {
    const { read, f } = setup({ ...readRoutes, "GET /youtube/v3/playlistItems": { body: { items: [] } } });
    expect(await read.listPosts(ctx, { limit: 5 })).toEqual([]);
    expect(f.calls.some((c) => c.path.endsWith("/videos"))).toBe(false);
  });

  it("reports insights as numbers, skipping hidden ones", async () => {
    const { read } = setup({
      ...readRoutes,
      "GET /youtube/v3/videos": { body: { items: [{ id: "vid1", statistics: { viewCount: "100", likeCount: "9" } }] } },
    });
    expect(await read.getPostInsights(ctx, "vid1")).toEqual([
      { name: "views", value: 100 },
      { name: "likes", value: 9 },
    ]);
  });

  it("says a video is not found", async () => {
    const { read } = setup({ ...readRoutes, "GET /youtube/v3/videos": { body: { items: [] } } });
    await expect(read.getPostInsights(ctx, "nope")).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("reads per-video retention curve with timestamps and relative performance", async () => {
    const { read, f } = setup({
      "GET /youtube/v3/videos": {
        body: {
          items: [
            {
              id: "vid1",
              snippet: { publishedAt: "2026-12-01T10:00:00Z" },
              contentDetails: { duration: "PT1M40S" },
            },
          ],
        },
      },
      "GET /v2/reports": (call) => {
        if (call.query.get("dimensions") === "elapsedVideoTimeRatio") {
          return {
            body: {
              columnHeaders: [
                { name: "elapsedVideoTimeRatio" },
                { name: "audienceWatchRatio" },
                { name: "relativeRetentionPerformance" },
              ],
              rows: [
                [0.5, 0.642, 0.71],
                [0.01, 0.985, 0.88],
                [1, 0.215, 0.42],
              ],
            },
          };
        }
        return {
          body: {
            columnHeaders: [{ name: "averageViewDuration" }, { name: "averageViewPercentage" }],
            rows: [[48, 48]],
          },
        };
      },
    });
    const res = await read.getVideoRetention!(ctx, "vid1");
    expect(res).toEqual({
      platform: "youtube",
      postId: "vid1",
      durationSeconds: 100,
      avgWatchSeconds: 48,
      avgWatchPct: 48,
      curveSupported: true,
      points: [
        { position: 0.01, seconds: 1, watchPct: 98.5, relativePerformance: 0.88 },
        { position: 0.5, seconds: 50, watchPct: 64.2, relativePerformance: 0.71 },
        { position: 1, seconds: 100, watchPct: 21.5, relativePerformance: 0.42 },
      ],
    });
    const curveCall = f.calls.find((c) => c.query.get("dimensions") === "elapsedVideoTimeRatio");
    expect(curveCall?.query.get("startDate")).toBe("2026-12-01");
    expect(curveCall?.query.get("filters")).toBe("video==vid1");
  });

  it("returns an explanatory note when YouTube retention rows are not yet available", async () => {
    const { read } = setup({
      "GET /youtube/v3/videos": {
        body: { items: [{ id: "vid1", contentDetails: { duration: "PT30S" } }] },
      },
      "GET /v2/reports": { body: { columnHeaders: [], rows: [] } },
    });
    const res = await read.getVideoRetention!(ctx, "vid1");
    expect(res.curveSupported).toBe(true);
    expect(res.durationSeconds).toBe(30);
    expect(res.points).toEqual([]);
    expect(res.note).toMatch(/24-48h/);
  });

  it("lists comments", async () => {
    const { read } = setup(readRoutes);
    expect(await read.listComments(ctx, "vid1", { limit: 5 })).toEqual([
      { id: "c1", text: "Great video", username: "Someone", timestamp: "2026-12-02T10:00:00Z" },
    ]);
  });

  it("rejects a response with an unexpected shape", async () => {
    const { read } = setup({ "GET /youtube/v3/channels": { body: { items: [{ nope: true }] } } });
    await expect(read.getProfile(ctx)).rejects.toMatchObject({ code: "PLATFORM_REJECTED" });
  });
});

describe("youtube remove", () => {
  const remove = (a: ReturnType<typeof setup>["adapter"], postId = "NEWVID1") =>
    a.remove!({ account, postId, accessToken: "TOKEN" });

  it("sends one DELETE for the video id", async () => {
    const { f, adapter } = setup({ "DELETE /youtube/v3/videos": { status: 204 } });
    await remove(adapter);
    expect(f.calls).toHaveLength(1);
    expect(f.calls[0]!.query.get("id")).toBe("NEWVID1");
    expect(f.calls[0]!.headers.get("authorization")).toBe("Bearer TOKEN");
  });

  it("refuses ids that are not video ids, without calling YouTube", async () => {
    const { f, adapter } = setup({});
    for (const bad of ["a,b", "x&part=snippet", "", "short", "../../x"]) {
      await expect(remove(adapter, bad)).rejects.toMatchObject({ code: "INVALID_INPUT" });
    }
    expect(f.calls).toHaveLength(0);
  });

  it("maps a missing video to a platform error", async () => {
    const { adapter } = setup({
      "DELETE /youtube/v3/videos": {
        status: 404,
        body: { error: { code: 404, message: "videoNotFound", errors: [{ reason: "videoNotFound" }] } },
      },
    });
    await expect(remove(adapter)).rejects.toMatchObject({ code: "PLATFORM_REJECTED" });
  });
});

describe("youtube comments", () => {
  const VIDEO_ID = "dQw4w9WgXcQ";
  const COMMENT_ID = "UgyNewThread123.Reply456";

  it("posts a top-level comment via commentThreads.insert", async () => {
    const { adapter, f } = setup({
      "POST /youtube/v3/commentThreads": { body: fixture("youtube", "comment-thread-created") },
    });
    const res = await adapter.comments!.createComment({
      account,
      postId: VIDEO_ID,
      text: "Nice video!",
      accessToken: "TOKEN",
    });
    expect(res).toEqual({ id: "UgyNewThread123" });
    expect(f.calls).toHaveLength(1);
    expect(f.calls[0]!.query.get("part")).toBe("snippet");
    expect(f.calls[0]!.headers.get("authorization")).toBe("Bearer TOKEN");
    expect(f.calls[0]!.json).toEqual({
      snippet: { videoId: VIDEO_ID, topLevelComment: { snippet: { textOriginal: "Nice video!" } } },
    });
  });

  it("replies to a comment via comments.insert", async () => {
    const { adapter, f } = setup({
      "POST /youtube/v3/comments": { body: fixture("youtube", "comment-reply-created") },
    });
    const res = await adapter.comments!.replyComment({
      account,
      commentId: COMMENT_ID,
      text: "Thanks!",
      accessToken: "TOKEN",
    });
    expect(res).toEqual({ id: "UgyNewThread123.Reply456" });
    expect(f.calls).toHaveLength(1);
    expect(f.calls[0]!.query.get("part")).toBe("snippet");
    expect(f.calls[0]!.json).toEqual({
      snippet: { parentId: COMMENT_ID, textOriginal: "Thanks!" },
    });
  });

  it("validates comment text and target ids without calling YouTube", async () => {
    const { adapter, f } = setup({});
    const comments = adapter.comments!;
    expect(comments.validate("")).toHaveLength(1);
    expect(comments.validate("a".repeat(10001))).toHaveLength(1);
    expect(comments.validate("a".repeat(10000))).toEqual([]);

    for (const badVideo of ["", "short", "a,b", "../../x"]) {
      expect(comments.validatePostId!(badVideo)).toBeDefined();
      await expect(
        comments.createComment({ account, postId: badVideo, text: "hi", accessToken: "TOKEN" }),
      ).rejects.toMatchObject({ code: "INVALID_INPUT" });
    }
    for (const badComment of ["", "short", "abc..def", "a/b/c/d"]) {
      expect(comments.validateCommentId!(badComment)).toBeDefined();
      await expect(
        comments.replyComment({ account, commentId: badComment, text: "hi", accessToken: "TOKEN" }),
      ).rejects.toMatchObject({ code: "INVALID_INPUT" });
    }
    expect(f.calls).toHaveLength(0);
  });

  it("maps quota and permission errors cleanly", async () => {
    const quota = setup({
      "POST /youtube/v3/commentThreads": { status: 403, body: fixture("youtube", "error-quota") },
    });
    await expect(
      quota.adapter.comments!.createComment({ account, postId: VIDEO_ID, text: "hi", accessToken: "TOKEN" }),
    ).rejects.toMatchObject({ code: "RATE_LIMITED" });

    const perm = setup({
      "POST /youtube/v3/comments": { status: 403, body: fixture("youtube", "error-permission") },
    });
    await expect(
      perm.adapter.comments!.replyComment({ account, commentId: COMMENT_ID, text: "hi", accessToken: "TOKEN" }),
    ).rejects.toMatchObject({ code: "PLATFORM_REJECTED" });
  });

  it("never retries a failed POST and warns to check the video on network error", async () => {
    const failing = vi.fn(() => Promise.reject(new Error("socket hang up")));
    const adapter = createYoutubeAdapter({ ...cfg, fetch: failing });
    await expect(
      adapter.comments!.createComment({ account, postId: VIDEO_ID, text: "hi", accessToken: "TOKEN" }),
    ).rejects.toMatchObject({ code: "NETWORK", message: expect.stringMatching(/Check the video before retrying/) });
    expect(failing).toHaveBeenCalledTimes(1);

    const failingReply = vi.fn(() => Promise.reject(new Error("timeout")));
    const replyAdapter = createYoutubeAdapter({ ...cfg, fetch: failingReply });
    await expect(
      replyAdapter.comments!.replyComment({ account, commentId: COMMENT_ID, text: "hi", accessToken: "TOKEN" }),
    ).rejects.toMatchObject({ code: "NETWORK", message: expect.stringMatching(/Check the video before retrying/) });
    expect(failingReply).toHaveBeenCalledTimes(1);
  });
});
