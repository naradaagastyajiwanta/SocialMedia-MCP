import { describe, expect, it, vi } from "vitest";
import type { Account, Draft } from "../../src/domain/types.js";
import { detectFacets } from "../../src/platforms/bluesky/facets.js";
import { createBlueskyAdapter } from "../../src/platforms/bluesky/index.js";
import { validateBluesky } from "../../src/platforms/bluesky/validate.js";
import { fakeFetch } from "../helpers/fake-fetch.js";

const makeJwt = (exp: number) => `h.${Buffer.from(JSON.stringify({ exp })).toString("base64url")}.s`;

const account: Account = {
  id: "bs1",
  platform: "bluesky",
  handle: "@tester.bsky.social",
  externalId: "did:plc:abc123",
  expiresAt: null,
  meta: { serviceUrl: "https://bsky.social" },
  createdAt: 0,
};
const draft = (extra: Partial<Draft> = {}): Draft => ({
  id: "d1",
  accountIds: ["bs1"],
  caption: "🚀 Check https://example.com #launch",
  media: [],
  options: {},
  scheduledAt: null,
  status: "draft",
  results: {},
  createdAt: 0,
  updatedAt: 0,
  ...extra,
});

describe("bluesky facets and validation", () => {
  it("computes exact UTF-8 byte offsets for URLs and hashtags after emojis", () => {
    const text = "🚀 Check https://example.com #launch";
    const facets = detectFacets(text);
    const buf = Buffer.from(text, "utf8");
    expect(facets).toHaveLength(2);
    expect(buf.subarray(facets[0]!.index.byteStart, facets[0]!.index.byteEnd).toString("utf8")).toBe(
      "https://example.com",
    );
    expect(buf.subarray(facets[1]!.index.byteStart, facets[1]!.index.byteEnd).toString("utf8")).toBe("#launch");
  });

  it("validates 300 graphemes, max 4 images, and rejects videos/documents", () => {
    expect(validateBluesky(draft())).toEqual([]);
    expect(validateBluesky(draft({ caption: "a".repeat(301) }))).toHaveLength(1);
    expect(validateBluesky(draft({ media: [{ url: "https://x.test/v.mp4", type: "video" }] }))).toHaveLength(1);
    expect(validateBluesky(draft({ media: [{ url: "https://x.test/a.pdf", type: "document" }] }))).toHaveLength(1);
  });
});

describe("bluesky contract", () => {
  it("logs in via createSession, refreshes via refreshSession, publishes, reads, replies preserving root, and deletes", async () => {
    const exp = Math.floor(Date.now() / 1000) + 7200;
    const f = fakeFetch({
      "POST /xrpc/com.atproto.server.createSession": {
        body: {
          did: "did:plc:abc123",
          handle: "tester.bsky.social",
          accessJwt: makeJwt(exp),
          refreshJwt: makeJwt(exp + 86400),
        },
      },
      "POST /xrpc/com.atproto.server.refreshSession": {
        body: {
          did: "did:plc:abc123",
          handle: "tester.bsky.social",
          accessJwt: makeJwt(exp + 100),
          refreshJwt: makeJwt(exp + 90000),
        },
      },
      "POST /xrpc/com.atproto.repo.uploadBlob": {
        body: { blob: { $type: "blob", ref: { $link: "bafy123" }, mimeType: "image/jpeg", size: 4 } },
      },
      "POST /xrpc/com.atproto.repo.createRecord": {
        body: { uri: "at://did:plc:abc123/app.bsky.feed.post/rkey1", cid: "cid1" },
      },
      "POST /xrpc/com.atproto.repo.deleteRecord": { body: {} },
      "GET /xrpc/app.bsky.actor.getProfile": {
        body: { did: "did:plc:abc123", handle: "tester.bsky.social", displayName: "Tester", followersCount: 12 },
      },
      "GET /xrpc/app.bsky.feed.getPosts": {
        body: {
          posts: [
            {
              uri: "at://did:plc:other/app.bsky.feed.post/child1",
              cid: "cid-child",
              author: { handle: "other.bsky.social" },
              likeCount: 5,
              repostCount: 2,
              replyCount: 1,
              quoteCount: 0,
              record: {
                text: "nested reply",
                reply: { root: { uri: "at://did:plc:root/app.bsky.feed.post/root1", cid: "cid-root" } },
              },
            },
          ],
        },
      },
    });
    const adapter = createBlueskyAdapter({
      fetch: f.fetch,
      download: vi.fn(() => Promise.resolve({ blob: new Blob(["jpeg"]), size: 4, contentType: "image/jpeg" })),
    });

    const session = await adapter.login({ identifier: "tester.bsky.social", appPassword: "app-pw-value" });
    expect(session.expiresAt).toBe(exp);
    const refreshed = await adapter.auth!.refresh({ accessToken: "old", refreshToken: session.refreshToken });
    expect(refreshed.expiresAt).toBe(exp + 100);

    const pub = await adapter.publish({
      account,
      accessToken: "JWT",
      draft: draft({
        media: [{ url: "https://cdn.example.com/a.jpg", type: "image" }],
        options: { alt_texts: ["Alt"] },
      }),
    });
    expect(pub).toEqual({
      ok: true,
      postId: "at://did:plc:abc123/app.bsky.feed.post/rkey1",
      url: "https://bsky.app/profile/tester.bsky.social/post/rkey1",
    });

    expect(await adapter.read!.getProfile({ account, accessToken: "JWT" })).toMatchObject({ followers: 12 });
    await adapter.comments!.replyComment({
      account,
      commentId: "at://did:plc:other/app.bsky.feed.post/child1",
      text: "Great point!",
      accessToken: "JWT",
    });
    const replyCall = f.calls.filter((c) => c.path === "/xrpc/com.atproto.repo.createRecord")[1]!;
    expect(replyCall.json).toMatchObject({
      record: {
        reply: {
          root: { uri: "at://did:plc:root/app.bsky.feed.post/root1", cid: "cid-root" },
          parent: { uri: "at://did:plc:other/app.bsky.feed.post/child1", cid: "cid-child" },
        },
      },
    });

    await adapter.remove!({ account, postId: "at://did:plc:abc123/app.bsky.feed.post/rkey1", accessToken: "JWT" });
    expect(f.count("POST /xrpc/com.atproto.repo.deleteRecord")).toBe(1);
  });
});
