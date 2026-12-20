import { describe, expect, it, vi } from "vitest";
import { AppError } from "../../src/core/errors.js";
import type { FetchedMedia } from "../../src/core/media-download.js";
import type { Account, Draft } from "../../src/domain/types.js";
import { LINKEDIN_VERSION } from "../../src/platforms/linkedin/api.js";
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
  caption: "Hello LinkedIn REST",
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
const pdf: FetchedMedia = {
  blob: new Blob(["%PDF-1.4"], { type: "application/pdf" }),
  size: 8,
  contentType: "application/pdf",
};
const video: FetchedMedia = {
  blob: new Blob(["0123456789"], { type: "video/mp4" }),
  size: 10,
  contentType: "video/mp4",
};
const POST_URN = "urn:li:share:6844785523593134080";

function setup(routes: Parameters<typeof fakeFetch>[0], download = vi.fn(() => Promise.resolve(image))) {
  const f = fakeFetch(routes);
  const adapter = createLinkedinAdapter({
    ...cfg,
    fetch: f.fetch,
    download,
    tuning: { sleep: () => Promise.resolve(), pollIntervalMs: 0, pollMaxAttempts: 3 },
  });
  return { f, adapter, download, auth: adapter.auth! };
}
const publish = (a: ReturnType<typeof setup>["adapter"], d = draft()) =>
  a.publish({ account, draft: d, accessToken: "TOKEN" });
const postOk = { "POST /rest/posts": { status: 201, headers: { "x-restli-id": POST_URN } } };

describe("linkedin OAuth", () => {
  it("builds the authorize URL with %20-separated scopes", () => {
    const raw = setup({}).auth.authorizeUrl("STATE");
    const url = new URL(raw);
    expect(url.origin + url.pathname).toBe("https://www.linkedin.com/oauth/v2/authorization");
    expect(raw).toContain("scope=openid%20profile%20w_member_social");
  });

  it("exchanges the code and reads member id from userinfo", async () => {
    const { f, auth } = setup({
      "POST /oauth/v2/accessToken": { body: fixture("linkedin", "token") },
      "GET /v2/userinfo": { body: fixture("linkedin", "userinfo") },
    });
    const acc = await auth.completeAuthorization("CODE");
    expect(acc).toMatchObject({ externalId: "782bbtaQ", handle: "Naj Test", accessToken: "LI_ACCESS" });
    expect(f.calls[1]!.headers.get("authorization")).toBe("Bearer LI_ACCESS");
  });

  it("refreshes tokens when a refresh token exists", async () => {
    const { auth } = setup({ "POST /oauth/v2/accessToken": { body: fixture("linkedin", "token-with-refresh") } });
    const next = await auth.refresh({ accessToken: "OLD", refreshToken: "REF" });
    expect(next.accessToken).toBe("LI_ACCESS");
    await expect(auth.refresh({ accessToken: "OLD" })).rejects.toMatchObject({ code: "AUTH_EXPIRED" });
  });
});

describe("linkedin REST validation", () => {
  it("accepts text, article card, up to 20 images, 1 video, or 1 PDF document", () => {
    expect(validateLinkedin(draft())).toEqual([]);
    expect(validateLinkedin(draft({ caption: "", options: { article_url: "https://example.com/post" } }))).toEqual([]);
    expect(validateLinkedin(draft({ media: Array.from({ length: 20 }, (_, i) => img(i)) }))).toEqual([]);
    expect(validateLinkedin(draft({ media: [{ url: "https://cdn.example.com/a.mp4", type: "video" }] }))).toEqual([]);
    expect(validateLinkedin(draft({ media: [{ url: "https://cdn.example.com/deck.pdf", type: "document" }] }))).toEqual(
      [],
    );
  });

  it("rejects mixed media, >20 images, article with media, and invalid visibility", () => {
    expect(validateLinkedin(draft({ caption: "" }))).toHaveLength(1);
    expect(validateLinkedin(draft({ media: Array.from({ length: 21 }, (_, i) => img(i)) }))).toHaveLength(1);
    expect(
      validateLinkedin(draft({ media: [img(), { url: "https://cdn.example.com/d.pdf", type: "document" }] })),
    ).toHaveLength(1);
    expect(validateLinkedin(draft({ media: [img()], options: { article_url: "https://example.com" } }))).toHaveLength(
      1,
    );
    expect(validateLinkedin(draft({ options: { visibility: "private" } }))).toHaveLength(1);
  });
});

describe("linkedin REST publish & delete", () => {
  it("publishes text via /rest/posts with Linkedin-Version header", async () => {
    const { f, adapter } = setup(postOk);
    const res = await publish(adapter, draft({ options: { visibility: "connections" } }));
    expect(res).toEqual({ ok: true, postId: POST_URN, url: `https://www.linkedin.com/feed/update/${POST_URN}` });
    const call = f.calls[0]!;
    expect(call.headers.get("linkedin-version")).toBe(LINKEDIN_VERSION);
    expect(call.headers.get("x-restli-protocol-version")).toBe("2.0.0");
    expect(call.json).toMatchObject({
      author: "urn:li:person:782bbtaQ",
      commentary: "Hello LinkedIn REST",
      visibility: "CONNECTIONS",
      lifecycleState: "PUBLISHED",
    });
  });

  it("publishes single and multi-image posts via /rest/images", async () => {
    const routes = {
      "POST /rest/images": { body: fixture("linkedin", "init-image") },
      "PUT /dms-uploads/sp/v2/image/upload": { status: 201 },
      ...postOk,
    };
    const single = setup(routes);
    await publish(single.adapter, draft({ media: [img(1)], options: { alt_text: "Hero image" } }));
    expect(single.f.calls[2]!.json).toMatchObject({
      content: { media: { id: "urn:li:image:C5522AQ123", altText: "Hero image" } },
    });

    const multi = setup(routes);
    await publish(multi.adapter, draft({ media: [img(1), img(2)], options: { alt_texts: ["One", "Two"] } }));
    expect(multi.f.calls[4]!.json).toMatchObject({
      content: {
        multiImage: {
          images: [
            { id: "urn:li:image:C5522AQ123", altText: "One" },
            { id: "urn:li:image:C5522AQ123", altText: "Two" },
          ],
        },
      },
    });
  });

  it("publishes a PDF document carousel via /rest/documents", async () => {
    const { f, adapter } = setup(
      {
        "POST /rest/documents": { body: fixture("linkedin", "init-document") },
        "PUT /dms-uploads/sp/v2/document/upload": { status: 201 },
        ...postOk,
      },
      vi.fn(() => Promise.resolve(pdf)),
    );
    await publish(
      adapter,
      draft({
        media: [{ url: "https://cdn.example.com/deck.pdf", type: "document" }],
        options: { document_title: "Deck" },
      }),
    );
    expect(f.calls[2]!.json).toMatchObject({
      content: { media: { id: "urn:li:document:C5519AQ456", title: "Deck" } },
    });
  });

  it("publishes a chunked multipart video via /rest/videos (ETag + finalize + poll)", async () => {
    const { f, adapter } = setup(
      {
        "POST /rest/videos": [{ body: fixture("linkedin", "init-video") }, { status: 200 }],
        "PUT /dms-uploads/sp/v2/video/part1": { status: 200, headers: { etag: "etag-1" } },
        "PUT /dms-uploads/sp/v2/video/part2": { status: 200, headers: { etag: "etag-2" } },
        "GET /rest/videos/urn%3Ali%3Avideo%3AC5505AQ789": { body: fixture("linkedin", "video-status-available") },
        ...postOk,
      },
      vi.fn(() => Promise.resolve(video)),
    );
    const res = await publish(adapter, draft({ media: [{ url: "https://cdn.example.com/v.mp4", type: "video" }] }));
    expect(res.ok).toBe(true);
    expect(f.calls[1]!.blobSize).toBe(5);
    expect(f.calls[2]!.blobSize).toBe(5);
    expect(f.calls[3]!.json).toEqual({
      finalizeUploadRequest: {
        video: "urn:li:video:C5505AQ789",
        uploadToken: "tok-up-1",
        uploadedPartIds: ["etag-1", "etag-2"],
      },
    });
    expect(f.calls[5]!.json).toMatchObject({ content: { media: { id: "urn:li:video:C5505AQ789" } } });
  });

  it("publishes an article card and deletes posts via /rest/posts", async () => {
    const { f, adapter } = setup({
      ...postOk,
      [`DELETE /rest/posts/${encodeURIComponent(POST_URN)}`]: { status: 204 },
    });
    await publish(
      adapter,
      draft({
        options: { article_url: "https://example.com", article_title: "My Guide", article_description: "Desc" },
      }),
    );
    expect(f.calls[0]!.json).toMatchObject({
      content: { article: { source: "https://example.com", title: "My Guide", description: "Desc" } },
    });
    await adapter.remove!({ account, postId: POST_URN, accessToken: "TOKEN" });
    expect(f.count(`DELETE /rest/posts/${encodeURIComponent(POST_URN)}`)).toBe(1);
    await expect(adapter.remove!({ account, postId: "bad-id", accessToken: "TOKEN" })).rejects.toMatchObject({
      code: "INVALID_INPUT",
    });
  });

  it("never retries createPost and maps 401/422 errors cleanly", async () => {
    const dup = setup({ "POST /rest/posts": { status: 422, body: fixture("linkedin", "error-duplicate") } });
    await expect(publish(dup.adapter)).rejects.toBeInstanceOf(AppError);
    expect(dup.f.count("POST /rest/posts")).toBe(1);

    const expired = setup({ "POST /rest/posts": { status: 401, body: fixture("linkedin", "error-401") } });
    await expect(publish(expired.adapter)).rejects.toMatchObject({ code: "AUTH_EXPIRED" });
  });
});
