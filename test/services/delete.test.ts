import { describe, expect, it, vi } from "vitest";
import { AppError } from "../../src/core/errors.js";
import type { RemoveInput } from "../../src/platforms/types.js";
import { fakeAdapter, testContext } from "../helpers/context.js";

function setup(remove: (i: RemoveInput) => Promise<void> = () => Promise.resolve(), withRemove = true) {
  const removeSpy = vi.fn(remove);
  const ctx = testContext([
    fakeAdapter(
      "linkedin",
      ({ account }) => Promise.resolve({ ok: true, postId: `post-of-${account.handle}`, url: "https://x/p" }),
      undefined,
      withRemove ? { remove: removeSpy } : {},
    ),
  ]);
  const acc = (h: string) =>
    ctx.accounts.save({ platform: "linkedin", handle: h, externalId: h, accessToken: `tok-${h}` });
  const published = async (...handles: string[]) => {
    const ids = handles.map(acc);
    const d = ctx.draftService.create({ accountIds: ids, caption: "my caption", media: [], options: {} });
    await ctx.publishService.publish(d.id, ctx.publishService.preview(d.id).confirmationToken);
    return { id: d.id, ids };
  };
  const removeWithPreview = async (draftId: string, accountId?: string) => {
    const p = ctx.deleteService.preview(draftId, accountId);
    return ctx.deleteService.remove(draftId, accountId, p.confirmationToken);
  };
  return { ctx, removeSpy, published, acc, removeWithPreview };
}

describe("deleteService", () => {
  it("previews without deleting", async () => {
    const { ctx, removeSpy, published } = setup();
    const { id } = await published("a");
    expect(ctx.deleteService.preview(id)).toMatchObject({
      preview: true,
      willDelete: { account: "linkedin/a", postId: "post-of-a", url: "https://x/p", caption: "my caption" },
    });
    expect(removeSpy).not.toHaveBeenCalled();
  });

  it("deletes the stored post id with a fresh token, marks it deleted and audits it", async () => {
    const { ctx, removeSpy, published, removeWithPreview } = setup();
    const { id, ids } = await published("a");
    await expect(ctx.deleteService.remove(id, undefined, "bad-token")).rejects.toMatchObject({ code: "INVALID_INPUT" });
    const d = await removeWithPreview(id);
    expect(removeSpy).toHaveBeenCalledWith(expect.objectContaining({ postId: "post-of-a", accessToken: "tok-a" }));
    expect(d.results[ids[0]!]).toMatchObject({ ok: true, postId: "post-of-a", deletedAt: expect.any(Number) });
    expect(ctx.audit.recent()[0]).toMatchObject({
      action: "delete_post",
      detail: { draftId: id, postId: "post-of-a", platform: "linkedin" },
    });
  });

  it("cannot delete twice, and says so", async () => {
    const { ctx, removeSpy, published, removeWithPreview } = setup();
    const { id, ids } = await published("a");
    await removeWithPreview(id);
    await expect(ctx.deleteService.remove(id, undefined, "t")).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(ctx.deleteService.remove(id, ids[0], "t")).rejects.toMatchObject({
      code: "CONFLICT",
      message: expect.stringContaining("already deleted"),
    });
    expect(removeSpy).toHaveBeenCalledTimes(1);
  });

  it("refuses a draft that was never published", async () => {
    const { ctx, removeSpy, acc } = setup();
    const d = ctx.draftService.create({ accountIds: [acc("a")], caption: "x", media: [], options: {} });
    await expect(ctx.deleteService.remove(d.id, undefined, "t")).rejects.toMatchObject({
      code: "NOT_FOUND",
      message: expect.stringContaining("Nothing to delete"),
    });
    expect(removeSpy).not.toHaveBeenCalled();
  });

  it("refuses an unknown draft", async () => {
    await expect(setup().ctx.deleteService.remove("nope", undefined, "t")).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("does not delete a post whose publish failed", async () => {
    const { ctx, removeSpy, acc } = setup();
    const bad = testContext([
      fakeAdapter("linkedin", () => Promise.reject(new AppError("PLATFORM_REJECTED", "no")), undefined, {
        remove: removeSpy,
      }),
    ]);
    const id = bad.accounts.save({ platform: "linkedin", handle: "z", externalId: "z", accessToken: "t" });
    const d = bad.draftService.create({ accountIds: [id], caption: "x", media: [], options: {} });
    await bad.publishService.publish(d.id, bad.publishService.preview(d.id).confirmationToken);
    await expect(bad.deleteService.remove(d.id, undefined, "t")).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(removeSpy).not.toHaveBeenCalled();
    void ctx;
    void acc;
  });

  it("with several accounts, asks which one; deletes only that one", async () => {
    const { ctx, removeSpy, published, removeWithPreview } = setup();
    const { id, ids } = await published("a", "b");
    await expect(ctx.deleteService.remove(id, undefined, "t")).rejects.toMatchObject({
      code: "INVALID_INPUT",
      message: expect.stringContaining("account_id"),
    });
    expect(removeSpy).not.toHaveBeenCalled();
    const d = await removeWithPreview(id, ids[1]);
    expect(removeSpy).toHaveBeenCalledTimes(1);
    expect(removeSpy).toHaveBeenCalledWith(expect.objectContaining({ postId: "post-of-b" }));
    expect(d.results[ids[0]!]?.deletedAt).toBeUndefined();
    expect(d.results[ids[1]!]?.deletedAt).toBeDefined();
  });

  it("ignores an account_id that is not part of the draft", async () => {
    const { ctx, removeSpy, published } = setup();
    const { id } = await published("a");
    await expect(ctx.deleteService.remove(id, "other-account", "t")).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(removeSpy).not.toHaveBeenCalled();
  });

  it("reports platforms that cannot delete, and keeps the post marked as live", async () => {
    const { ctx, published, removeWithPreview } = setup(undefined, false);
    const { id, ids } = await published("a");
    await expect(removeWithPreview(id)).rejects.toMatchObject({ code: "NOT_IMPLEMENTED" });
    expect(ctx.drafts.get(id)!.results[ids[0]!]?.deletedAt).toBeUndefined();
  });

  it("keeps the post marked as live when the platform refuses", async () => {
    const { ctx, published, removeWithPreview } = setup(() =>
      Promise.reject(new AppError("PLATFORM_REJECTED", "forbidden")),
    );
    const { id, ids } = await published("a");
    await expect(removeWithPreview(id)).rejects.toMatchObject({ code: "PLATFORM_REJECTED" });
    expect(ctx.drafts.get(id)!.results[ids[0]!]?.deletedAt).toBeUndefined();
    expect(ctx.audit.recent().some((r) => r.action === "delete_post")).toBe(false);
  });
});
