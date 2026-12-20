import { describe, expect, it } from "vitest";
import { fakeAdapter, testContext } from "../helpers/context.js";

function setup() {
  const ctx = testContext([fakeAdapter("instagram"), fakeAdapter("youtube")]);
  const add = (platform: string, handle: string) =>
    ctx.accounts.save({
      platform,
      handle,
      externalId: handle,
      accessToken: `tok-${handle}`,
      refreshToken: `ref-${handle}`,
    });
  return { ctx, add };
}
const draftFor = (ctx: ReturnType<typeof setup>["ctx"], ...ids: string[]) =>
  ctx.draftService.create({ accountIds: ids, caption: "x", media: [], options: {} });

describe("accountService.disconnect", () => {
  it("previews without removing anything", () => {
    const { ctx, add } = setup();
    const a = add("instagram", "@a");
    draftFor(ctx, a);
    expect(ctx.accountService.preview(a)).toMatchObject({
      preview: true,
      willDisconnect: "instagram/@a",
      unfinishedDrafts: 1,
      publishedPosts: 0,
    });
    expect(ctx.accounts.get(a)).toBeDefined();
  });

  it("counts unfinished drafts and live posts separately", async () => {
    const { ctx, add } = setup();
    const a = add("instagram", "@a");
    const published = draftFor(ctx, a);
    await ctx.publishService.publish(published.id, ctx.publishService.preview(published.id).confirmationToken);
    draftFor(ctx, a);
    expect(ctx.accountService.preview(a)).toMatchObject({ unfinishedDrafts: 1, publishedPosts: 1 });
  });

  it("removes only that account, with its tokens, and audits it", () => {
    const { ctx, add } = setup();
    const a = add("instagram", "@a");
    const b = add("instagram", "@b");
    const token = ctx.accountService.preview(a).confirmationToken;
    expect(() => ctx.accountService.remove(a, "wrong")).toThrow(/confirmation_token/);
    expect(ctx.accountService.remove(a, token)).toEqual({ disconnected: "instagram/@a" });
    expect(ctx.accounts.get(a)).toBeUndefined();
    expect(ctx.accounts.getRefreshToken(a)).toBeUndefined();
    expect(ctx.accounts.get(b)).toBeDefined();
    expect(ctx.accounts.getAccessToken(b)).toBe("tok-@b");
    expect(ctx.audit.recent()[0]).toMatchObject({
      action: "disconnect_account",
      detail: { id: a, platform: "instagram", handle: "@a" },
    });
    expect(JSON.stringify(ctx.audit.recent()[0])).not.toContain("tok-@a");
  });

  it("makes unfinished drafts for that account unpublishable, with a clear error", async () => {
    const { ctx, add } = setup();
    const a = add("instagram", "@a");
    const d = draftFor(ctx, a);
    ctx.accountService.remove(a, ctx.accountService.preview(a).confirmationToken);
    await expect(ctx.publishService.publish(d.id, "t")).rejects.toMatchObject({ code: "INVALID_INPUT" });
  });

  it("does not touch drafts of other accounts", async () => {
    const { ctx, add } = setup();
    const a = add("instagram", "@a");
    const b = add("youtube", "@b");
    const d = draftFor(ctx, b);
    ctx.accountService.remove(a, ctx.accountService.preview(a).confirmationToken);
    expect((await ctx.publishService.publish(d.id, ctx.publishService.preview(d.id).confirmationToken)).status).toBe(
      "published",
    );
  });

  it("refuses while a post is being published to the account", () => {
    const { ctx, add } = setup();
    const a = add("instagram", "@a");
    const d = draftFor(ctx, a);
    expect(ctx.drafts.claimForPublishing(d.id)).toBe(true);
    expect(() => ctx.accountService.remove(a, "t")).toThrow(/being published/);
    expect(() => ctx.accountService.preview(a)).toThrow(/being published/);
    expect(ctx.accounts.get(a)).toBeDefined();
  });

  it("reports an unknown account", () => {
    expect(() => setup().ctx.accountService.remove("nope", "t")).toThrow(/not found/);
  });

  it("finds drafts by account id exactly (no partial matches)", () => {
    const { ctx, add } = setup();
    const a = add("instagram", "@a");
    const b = add("instagram", "@b");
    draftFor(ctx, a, b);
    expect(ctx.drafts.listByAccount(a)).toHaveLength(1);
    expect(ctx.drafts.listByAccount(a.slice(0, 8))).toHaveLength(0);
    expect(ctx.drafts.listByAccount("nope")).toHaveLength(0);
  });
});
