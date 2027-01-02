import { describe, expect, it } from "vitest";
import { fakeAdapter, testContext } from "../helpers/context.js";

const reader = {
  getProfile: ({ accessToken }: { accessToken: string }) => Promise.resolve({ handle: `seen:${accessToken}` }),
  listPosts: (_c: unknown, { limit }: { limit: number }) =>
    Promise.resolve([{ id: String(limit), mediaType: "IMAGE" }]),
  getPostInsights: () => Promise.resolve([{ name: "reach", value: 5 }]),
  listComments: () => Promise.resolve([{ id: "c", text: "hi" }]),
};
const setup = (extras = { read: reader }) => {
  const ctx = testContext([fakeAdapter("instagram", undefined, undefined, extras)]);
  const id = ctx.accounts.save({ platform: "instagram", handle: "@a", externalId: "1", accessToken: "tok" });
  return { ctx, id };
};

describe("readService", () => {
  it("passes the decrypted token and the requested limit to the adapter", async () => {
    const { ctx, id } = setup();
    expect(await ctx.readService.profile(id)).toEqual({ handle: "seen:tok" });
    expect(await ctx.readService.posts(id, 7)).toEqual([{ id: "7", mediaType: "IMAGE" }]);
    expect(await ctx.readService.insights(id, "p")).toEqual([{ name: "reach", value: 5 }]);
    expect(await ctx.readService.comments(id, "p", 3)).toEqual([{ id: "c", text: "hi" }]);
    await expect(ctx.readService.videoRetention(id, "p")).rejects.toMatchObject({ code: "NOT_IMPLEMENTED" });
  });

  it("reports an unknown account", async () => {
    await expect(setup().ctx.readService.profile("nope")).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("asks to reconnect when the stored token has expired, without calling the platform", async () => {
    const { ctx } = setup();
    const old = ctx.accounts.save({
      platform: "instagram",
      handle: "@old",
      externalId: "2",
      accessToken: "t",
      expiresAt: 1000,
    });
    await expect(ctx.readService.profile(old)).rejects.toMatchObject({
      code: "AUTH_EXPIRED",
      message: expect.stringContaining("reconnect"),
    });
  });

  it("says so when the platform has no read support yet", async () => {
    const ctx = testContext([fakeAdapter("youtube")]);
    const id = ctx.accounts.save({ platform: "youtube", handle: "@y", externalId: "1", accessToken: "t" });
    await expect(ctx.readService.profile(id)).rejects.toMatchObject({ code: "NOT_IMPLEMENTED" });
  });
});
