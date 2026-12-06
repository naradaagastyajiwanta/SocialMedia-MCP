import { describe, expect, it, vi } from "vitest";
import { AppError } from "../../src/core/errors.js";
import type { FetchedMedia } from "../../src/core/media-download.js";
import type { Account, Draft } from "../../src/domain/types.js";
import { createLinkedinAdapter } from "../../src/platforms/linkedin/index.js";
import { validateLinkedin } from "../../src/platforms/linkedin/validate.js";
import { fakeFetch, fixture } from "../helpers/fake-fetch.js";

const cfg = {
  clientId: "CID",
  clientSecret: "CSECRET",
  redirectUri: "https://social.example.com/oauth/linkedin/callback",
};
const account: Account = {
  id: "a1",
  platform: "linkedin",
  handle: "Naj Test",
  externalId: "782bbtaQ",
  expiresAt: null,
  meta: {},
  createdAt: 0,
};
const img = (n = 1) => ({ url: `https://cdn.example.com/${n}.jpg`, type: "image" as const });
const draft = (extra: Partial<Draft> = {}): Draft => ({
  id: "d1",
  accountIds: ["a1"],
  caption: "Hello LinkedIn",
  media: [],
  options: {},
  scheduledAt: null,
  status: "draft",
  results: {},
  createdAt: 0,
  updatedAt: 0,
  ...extra,
});
const image: FetchedMedia = { blob: new Blob(["img"], { type: "image/jpeg" }), size: 3, contentType: "image/jpeg" };
const POST_URN = "urn:li:share:6844785523593134080";

function setup(routes: Parameters<typeof fakeFetch>[0], download = vi.fn(() => Promise.resolve(image))) {
  const f = fakeFetch(routes);
  const adapter = createLinkedinAdapter({ ...cfg, fetch: f.fetch, download });
  return { f, adapter, download, auth: adapter.auth! };
}
const publish = (a: ReturnType<typeof setup>["adapter"], d = draft()) =>
  a.publish({ account, draft: d, accessToken: "TOKEN" });
const postOk = { "POST /v2/ugcPosts": { status: 201, headers: { "x-restli-id": POST_URN } } };
const imageRoutes = {
  "POST /v2/assets": { body: fixture("linkedin", "register-upload") },
  "PUT /mediaUpload/C5522AQ/feedshare-uploadedImage/0": { status: 201 },
  ...postOk,
};

describe("linkedin OAuth", () => {
  it("builds the authorize URL with %20-separated scopes", () => {
    const raw = setup({}).auth.authorizeUrl("STATE");
    const url = new URL(raw);
    expect(url.origin + url.pathname).toBe("https://www.linkedin.com/oauth/v2/authorization");
    expect(url.searchParams.get("scope")).toBe("openid profile w_member_social");
    expect(raw).toContain("scope=openid%20profile%20w_member_social");
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      response_type: "code",
      client_id: "CID",
      state: "STATE",
      redirect_uri: cfg.redirectUri,
    });
  });

  it("exchanges the code and reads the member id from userinfo", async () => {
    const { f, auth } = setup({
      "POST /oauth/v2/accessToken": { body: fixture("linkedin", "token") },
      "GET /v2/userinfo": { body: fixture("linkedin", "userinfo") },
    });
    const acc = await auth.completeAuthorization("CODE");
    expect(acc).toMatchObject({ externalId: "782bbtaQ", handle: "Naj Test", accessToken: "LI_ACCESS" });
    expect(acc.refreshToken).toBeUndefined();
    expect(acc.expiresAt).toBeGreaterThan(Date.now() / 1000 + 5_000_000);
    expect(f.calls[0]!.form.get("grant_type")).toBe("authorization_code");
    expect(f.calls[1]!.headers.get("authorization")).toBe("Bearer LI_ACCESS");
  });

  it("keeps the refresh token when LinkedIn provides one", async () => {
    const { auth } = setup({
      "POST /oauth/v2/accessToken": { body: fixture("linkedin", "token-with-refresh") },
      "GET /v2/userinfo": { body: fixture("linkedin", "userinfo") },
    });
    expect((await auth.completeAuthorization("CODE")).refreshToken).toBe("LI_REFRESH");
  });

  it("refreshes with the refresh token", async () => {
    const { f, auth } = setup({ "POST /oauth/v2/accessToken": { body: fixture("linkedin", "token-with-refresh") } });
    const r = await auth.refresh({ accessToken: "OLD", refreshToken: "LI_REFRESH" });
    expect(r).toMatchObject({ accessToken: "LI_ACCESS", refreshToken: "LI_REFRESH" });
    expect(f.calls[0]!.form.get("grant_type")).toBe("refresh_token");
    expect(f.calls[0]!.form.get("refresh_token")).toBe("LI_REFRESH");
  });

  it("asks to reconnect when there is no refresh token", async () => {
    await expect(setup({}).auth.refresh({ accessToken: "x" })).rejects.toMatchObject({ code: "AUTH_EXPIRED" });
  });

  it("has no read side (analytics need partner approval)", () => expect(setup({}).adapter.read).toBeUndefined());
});

describe("linkedin validation", () => {
  it("accepts text, or images alone", () => {
    expect(validateLinkedin(draft())).toEqual([]);
    expect(validateLinkedin(draft({ caption: "", media: [img()] }))).toEqual([]);
  });
  it("needs text or an image", () =>
    expect(validateLinkedin(draft({ caption: "  " }))).toContainEqual(expect.stringContaining("needs text")));
  it("limits text to 3000 characters", () => {
    expect(validateLinkedin(draft({ caption: "x".repeat(3000) }))).toEqual([]);
    expect(validateLinkedin(draft({ caption: "x".repeat(3001) }))).toContainEqual(expect.stringContaining("3001"));
  });
  it("limits images to 9", () => {
    expect(validateLinkedin(draft({ media: Array.from({ length: 9 }, (_, i) => img(i)) }))).toEqual([]);
    expect(validateLinkedin(draft({ media: Array.from({ length: 10 }, (_, i) => img(i)) }))).toContainEqual(
      expect.stringContaining("at most 9"),
    );
  });
  it("accepts one video, refuses two, and refuses a video mixed with images", () => {
    const video = { url: "https://x/v.mp4", type: "video" as const };
    expect(validateLinkedin(draft({ media: [video] }))).toEqual([]);
    expect(validateLinkedin(draft({ media: [video, video] }))).toContainEqual(expect.stringContaining("only 1 video"));
    expect(validateLinkedin(draft({ media: [video, img()] }))).toContainEqual(expect.stringContaining("mix"));
  });
  it("needs https URLs and a known visibility", () => {
    expect(validateLinkedin(draft({ media: [{ url: "http://x/a.jpg", type: "image" }] }))).toContainEqual(
      expect.stringContaining("https"),
    );
    expect(validateLinkedin(draft({ options: { visibility: "world" } }))).toContainEqual(
      expect.stringContaining("visibility"),
    );
  });
});

const video: FetchedMedia = { blob: new Blob(["vid"], { type: "video/mp4" }), size: 3, contentType: "video/mp4" };
const videoItem = { url: "https://cdn.example.com/v.mp4", type: "video" as const };
const status = (...s: string[]) => ({
  body: { recipes: s.map((x) => ({ recipe: "urn:li:digitalmediaRecipe:feedshare-video", status: x })) },
});
const videoRoutes = {
  "POST /v2/assets": { body: fixture("linkedin", "register-upload-video") },
  "PUT /dms-uploads/C5605AQ/uploadedVideo/0": { status: 201 },
  "GET /v2/assets/C5605AQ": status("AVAILABLE"),
  ...postOk,
};
const fastTuning = { sleep: () => Promise.resolve(), pollIntervalMs: 0, pollMaxAttempts: 3 };
function setupVideo(routes: Parameters<typeof fakeFetch>[0], dl = vi.fn(() => Promise.resolve(video))) {
  const f = fakeFetch(routes);
  const adapter = createLinkedinAdapter({ ...cfg, fetch: f.fetch, download: dl, tuning: fastTuning });
  return { f, adapter, download: dl };
}

describe("linkedin video publish", () => {
  it("registers, uploads, waits for AVAILABLE, then posts as VIDEO", async () => {
    const { f, adapter, download } = setupVideo({
      ...videoRoutes,
      "GET /v2/assets/C5605AQ": [status("PROCESSING"), status("AVAILABLE")],
    });
    const r = await publish(adapter, draft({ media: [videoItem] }));
    expect(r).toMatchObject({ ok: true, postId: POST_URN });
    expect(download).toHaveBeenCalledWith(videoItem.url, { maxBytes: 200 * 1024 * 1024 });
    expect(f.calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      "POST /v2/assets",
      "PUT /dms-uploads/C5605AQ/uploadedVideo/0",
      "GET /v2/assets/C5605AQ",
      "GET /v2/assets/C5605AQ",
      "POST /v2/ugcPosts",
    ]);
    expect(JSON.stringify(f.calls[0]!.json)).toContain("urn:li:digitalmediaRecipe:feedshare-video");
    expect(f.calls[1]!.headers.get("media-type-family")).toBe("VIDEO");
    expect(f.calls[1]!.headers.get("authorization")).toBe("Bearer TOKEN");
    expect(f.calls[1]!.blobSize).toBe(3);
    const post = JSON.stringify(f.calls[4]!.json);
    expect(post).toContain('"shareMediaCategory":"VIDEO"');
    expect(post).toContain("urn:li:digitalmediaAsset:C5605AQ");
  });

  it("creates NO post when LinkedIn reports a processing error", async () => {
    const { f, adapter } = setupVideo({ ...videoRoutes, "GET /v2/assets/C5605AQ": status("CLIENT_ERROR") });
    await expect(publish(adapter, draft({ media: [videoItem] }))).rejects.toMatchObject({
      code: "PLATFORM_REJECTED",
      message: expect.stringContaining("CLIENT_ERROR"),
    });
    expect(f.calls.some((c) => c.path.endsWith("/ugcPosts"))).toBe(false);
  });

  it("creates NO post and says so when processing takes too long", async () => {
    const { f, adapter } = setupVideo({ ...videoRoutes, "GET /v2/assets/C5605AQ": status("PROCESSING") });
    await expect(publish(adapter, draft({ media: [videoItem] }))).rejects.toMatchObject({
      message: expect.stringContaining("Nothing was published"),
    });
    expect(f.count("GET /v2/assets/C5605AQ")).toBe(3);
    expect(f.calls.some((c) => c.path.endsWith("/ugcPosts"))).toBe(false);
  });

  it("creates NO post when the video upload fails", async () => {
    const { f, adapter } = setupVideo({
      ...videoRoutes,
      "PUT /dms-uploads/C5605AQ/uploadedVideo/0": { status: 500, body: { message: "boom" } },
    });
    await expect(publish(adapter, draft({ media: [videoItem] }))).rejects.toBeInstanceOf(AppError);
    expect(f.calls.some((c) => c.path.endsWith("/ugcPosts"))).toBe(false);
  });

  it("refuses a URL that is not a video, before contacting LinkedIn", async () => {
    const { f, adapter } = setupVideo(
      videoRoutes,
      vi.fn(() => Promise.resolve(image)),
    );
    await expect(publish(adapter, draft({ media: [videoItem] }))).rejects.toMatchObject({ code: "INVALID_INPUT" });
    expect(f.calls).toHaveLength(0);
  });

  it("waits between checks, but not after the last one", async () => {
    const sleep = vi.fn(() => Promise.resolve());
    const f = fakeFetch({ ...videoRoutes, "GET /v2/assets/C5605AQ": status("PROCESSING") });
    const adapter = createLinkedinAdapter({
      ...cfg,
      fetch: f.fetch,
      download: vi.fn(() => Promise.resolve(video)),
      tuning: { sleep, pollIntervalMs: 7, pollMaxAttempts: 3 },
    });
    await expect(publish(adapter, draft({ media: [videoItem] }))).rejects.toBeInstanceOf(AppError);
    expect(sleep.mock.calls).toEqual([[7], [7]]);
  });

  it("never puts an unexpected asset id into a request path", async () => {
    const hostile = {
      value: {
        ...(fixture("linkedin", "register-upload-video") as { value: object }).value,
        asset: "urn:li:digitalmediaAsset:../../me",
      },
    };
    const { f, adapter } = setupVideo({ ...videoRoutes, "POST /v2/assets": { body: hostile } });
    await expect(publish(adapter, draft({ media: [videoItem] }))).rejects.toMatchObject({ code: "INVALID_INPUT" });
    expect(f.calls.some((c) => c.method === "GET")).toBe(false);
    expect(f.calls.some((c) => c.path.endsWith("/ugcPosts"))).toBe(false);
  });

  it("treats an empty status list as not ready yet", async () => {
    const { adapter } = setupVideo({ ...videoRoutes, "GET /v2/assets/C5605AQ": { body: { recipes: [] } } });
    await expect(publish(adapter, draft({ media: [videoItem] }))).rejects.toMatchObject({
      message: expect.stringContaining("still processing"),
    });
  });
});

describe("linkedin publish", () => {
  it("publishes text as a member post and returns the URN from x-restli-id", async () => {
    const { f, adapter, download } = setup(postOk);
    const r = await publish(adapter);
    expect(r).toEqual({ ok: true, postId: POST_URN, url: `https://www.linkedin.com/feed/update/${POST_URN}` });
    expect(download).not.toHaveBeenCalled();
    expect(f.calls).toHaveLength(1);
    expect(f.calls[0]!.headers.get("x-restli-protocol-version")).toBe("2.0.0");
    expect(f.calls[0]!.json).toEqual({
      author: "urn:li:person:782bbtaQ",
      lifecycleState: "PUBLISHED",
      specificContent: {
        "com.linkedin.ugc.ShareContent": { shareCommentary: { text: "Hello LinkedIn" }, shareMediaCategory: "NONE" },
      },
      visibility: { "com.linkedin.ugc.MemberNetworkVisibility": "PUBLIC" },
    });
  });

  it("maps visibility 'connections'", async () => {
    const { f, adapter } = setup(postOk);
    await publish(adapter, draft({ options: { visibility: "connections" } }));
    expect(JSON.stringify(f.calls[0]!.json)).toContain('"CONNECTIONS"');
  });

  it("uploads each image (register, then bytes) before creating the post", async () => {
    const { f, adapter } = setup(imageRoutes);
    await publish(adapter, draft({ media: [img(1), img(2)] }));
    expect(f.calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      "POST /v2/assets",
      "PUT /mediaUpload/C5522AQ/feedshare-uploadedImage/0",
      "POST /v2/assets",
      "PUT /mediaUpload/C5522AQ/feedshare-uploadedImage/0",
      "POST /v2/ugcPosts",
    ]);
    expect(f.calls[0]!.query.get("action")).toBe("registerUpload");
    expect(JSON.stringify(f.calls[0]!.json)).toContain("urn:li:person:782bbtaQ");
    expect(f.calls[1]!.blobSize).toBe(3);
    const content = JSON.stringify(f.calls[4]!.json);
    expect(content).toContain('"shareMediaCategory":"IMAGE"');
    expect(content.match(/urn:li:digitalmediaAsset:C5522AQ/g)).toHaveLength(2);
  });

  it("creates NO post when an image upload fails", async () => {
    const { f, adapter } = setup({
      ...imageRoutes,
      "PUT /mediaUpload/C5522AQ/feedshare-uploadedImage/0": { status: 500, body: { message: "boom" } },
    });
    await expect(publish(adapter, draft({ media: [img()] }))).rejects.toBeInstanceOf(AppError);
    expect(f.calls.some((c) => c.path.endsWith("/ugcPosts"))).toBe(false);
  });

  it("creates NO post when a download is refused", async () => {
    const { f, adapter } = setup(
      imageRoutes,
      vi.fn(() => Promise.reject(new AppError("INVALID_INPUT", "blocked"))),
    );
    await expect(publish(adapter, draft({ media: [img()] }))).rejects.toMatchObject({ message: "blocked" });
    expect(f.calls).toHaveLength(0);
  });

  it("refuses a URL that is not an image", async () => {
    const { f, adapter } = setup(
      imageRoutes,
      vi.fn(() => Promise.resolve({ ...image, contentType: "text/html" })),
    );
    await expect(publish(adapter, draft({ media: [img()] }))).rejects.toMatchObject({ code: "INVALID_INPUT" });
    expect(f.calls).toHaveLength(0);
  });

  it("posts exactly once and never retries after a server error", async () => {
    const { f, adapter } = setup({ "POST /v2/ugcPosts": { status: 503, body: { message: "down" } } });
    await expect(publish(adapter)).rejects.toBeInstanceOf(AppError);
    expect(f.calls).toHaveLength(1);
  });

  it("says the outcome is unknown when the connection drops while posting", async () => {
    const failing = vi.fn(() => Promise.reject(new TypeError("fetch failed")));
    const adapter = createLinkedinAdapter({ ...cfg, fetch: failing });
    await expect(publish(adapter)).rejects.toMatchObject({
      code: "NETWORK",
      message: expect.stringContaining("Check your profile"),
    });
    expect(failing).toHaveBeenCalledTimes(1);
  });

  it("fails loudly when LinkedIn returns no post id", async () => {
    const { adapter } = setup({ "POST /v2/ugcPosts": { status: 201 } });
    await expect(publish(adapter)).rejects.toMatchObject({ message: expect.stringContaining("no id") });
  });

  it("maps 401, 403, 429 and duplicate-content errors", async () => {
    const run = (status: number, body: unknown) => publish(setup({ "POST /v2/ugcPosts": { status, body } }).adapter);
    await expect(run(401, fixture("linkedin", "error-401"))).rejects.toMatchObject({ code: "AUTH_EXPIRED" });
    await expect(run(403, { message: "nope" })).rejects.toMatchObject({
      code: "PLATFORM_REJECTED",
      message: expect.stringContaining("w_member_social"),
    });
    await expect(run(429, { message: "slow" })).rejects.toMatchObject({ code: "RATE_LIMITED" });
    await expect(run(422, fixture("linkedin", "error-duplicate"))).rejects.toMatchObject({
      code: "PLATFORM_REJECTED",
      message: expect.stringContaining("duplicate"),
    });
  });

  it("needs a member id on the account", async () => {
    const { adapter } = setup({});
    await expect(
      adapter.publish({ account: { ...account, externalId: "" }, draft: draft(), accessToken: "T" }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
  });
});

describe("linkedin remove", () => {
  const remove = (a: ReturnType<typeof setup>["adapter"], postId = POST_URN) =>
    a.remove!({ account, postId, accessToken: "TOKEN" });

  it("sends one DELETE for the URL-encoded post URN", async () => {
    const { f, adapter } = setup({ [`DELETE /v2/ugcPosts/${encodeURIComponent(POST_URN)}`]: { status: 204 } });
    await remove(adapter);
    expect(f.calls).toHaveLength(1);
    expect(f.calls[0]!.method).toBe("DELETE");
    expect(f.calls[0]!.headers.get("authorization")).toBe("Bearer TOKEN");
  });

  it("refuses ids that are not LinkedIn post URNs, without calling LinkedIn", async () => {
    const { f, adapter } = setup({});
    for (const bad of ["../me", "urn:li:person:782bbtaQ", "urn:li:share:12/../x", "", "123"]) {
      await expect(remove(adapter, bad)).rejects.toMatchObject({ code: "INVALID_INPUT" });
    }
    expect(f.calls).toHaveLength(0);
  });

  it("reports LinkedIn errors and does not retry", async () => {
    const path = `DELETE /v2/ugcPosts/${encodeURIComponent(POST_URN)}`;
    const { f, adapter } = setup({ [path]: { status: 403, body: { message: "not allowed" } } });
    await expect(remove(adapter)).rejects.toMatchObject({ code: "PLATFORM_REJECTED" });
    expect(f.calls).toHaveLength(1);
  });
});
