import { describe, expect, it, vi } from "vitest";
import { AppError } from "../../src/core/errors.js";
import type { PlatformComments } from "../../src/platforms/types.js";
import { fakeAdapter, testContext } from "../helpers/context.js";

function setup(overrides: Partial<PlatformComments> = {}, withComments = true) {
  const comments: PlatformComments = {
    validate: (text) => (text.trim() ? [] : ["empty"]),
    validatePostId: (id) => (id === "bad-post" ? "bad post id" : undefined),
    validateCommentId: (id) => (id === "bad-comment" ? "bad comment id" : undefined),
    createComment: vi.fn(() => Promise.resolve({ id: "c-new-1" })),
    replyComment: vi.fn(() => Promise.resolve({ id: "r-new-1" })),
    ...overrides,
  };
  const ctx = testContext([fakeAdapter("instagram", undefined, undefined, withComments ? { comments } : {})]);
  const accountId = ctx.accounts.save({
    platform: "instagram",
    handle: "@tester",
    externalId: "123",
    accessToken: "secret-tok-xyz",
  });
  return { ctx, accountId, comments };
}

describe("commentService", () => {
  it("previews create_comment without calling the adapter", () => {
    const { ctx, accountId, comments } = setup();
    const preview = ctx.commentService.previewCreate({
      accountId,
      postId: "17900000001",
      text: "  Nice post!  ",
    });
    expect(preview).toMatchObject({
      preview: true,
      willComment: { account: "instagram/@tester", postId: "17900000001", text: "Nice post!" },
    });
    expect(comments.createComment).not.toHaveBeenCalled();
    expect(ctx.audit.recent()).toHaveLength(0);
  });

  it("previews reply_comment without calling the adapter", () => {
    const { ctx, accountId, comments } = setup();
    const preview = ctx.commentService.previewReply({
      accountId,
      commentId: "17900000002",
      text: "  Thanks!  ",
    });
    expect(preview).toMatchObject({
      preview: true,
      willReply: { account: "instagram/@tester", commentId: "17900000002", text: "Thanks!" },
    });
    expect(comments.replyComment).not.toHaveBeenCalled();
    expect(ctx.audit.recent()).toHaveLength(0);
  });

  it("posts a trimmed comment with a fresh token and records audit without leaking tokens", async () => {
    const { ctx, accountId, comments } = setup();
    const preview = ctx.commentService.previewCreate({
      accountId,
      postId: "17900000001",
      text: "  Great video  ",
    });
    const res = await ctx.commentService.create({
      accountId,
      postId: "17900000001",
      text: "  Great video  ",
      confirmationToken: preview.confirmationToken,
    });
    expect(res).toEqual({
      ok: true,
      id: "c-new-1",
      account: "instagram/@tester",
      postId: "17900000001",
    });
    expect(comments.createComment).toHaveBeenCalledWith({
      account: expect.objectContaining({ id: accountId }),
      postId: "17900000001",
      text: "Great video",
      accessToken: "secret-tok-xyz",
    });
    const entry = ctx.audit.recent()[0];
    expect(entry).toMatchObject({
      action: "create_comment",
      detail: { accountId, platform: "instagram", postId: "17900000001", commentId: "c-new-1" },
    });
    expect(JSON.stringify(entry)).not.toContain("secret-tok-xyz");
  });

  it("posts a trimmed reply with a fresh token and records audit without leaking tokens", async () => {
    const { ctx, accountId, comments } = setup();
    const preview = ctx.commentService.previewReply({
      accountId,
      commentId: "17900000002",
      text: "  Appreciate it!  ",
    });
    await expect(
      ctx.commentService.reply({
        accountId,
        commentId: "17900000002",
        text: "Modified text!",
        confirmationToken: preview.confirmationToken,
      }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
    const fresh = ctx.commentService.previewReply({
      accountId,
      commentId: "17900000002",
      text: "  Appreciate it!  ",
    });
    const res = await ctx.commentService.reply({
      accountId,
      commentId: "17900000002",
      text: "  Appreciate it!  ",
      confirmationToken: fresh.confirmationToken,
    });
    expect(res).toEqual({
      ok: true,
      id: "r-new-1",
      account: "instagram/@tester",
      parentCommentId: "17900000002",
    });
    expect(comments.replyComment).toHaveBeenCalledWith({
      account: expect.objectContaining({ id: accountId }),
      commentId: "17900000002",
      text: "Appreciate it!",
      accessToken: "secret-tok-xyz",
    });
    const entry = ctx.audit.recent()[0];
    expect(entry).toMatchObject({
      action: "reply_comment",
      detail: { accountId, platform: "instagram", commentId: "17900000002", replyId: "r-new-1" },
    });
    expect(JSON.stringify(entry)).not.toContain("secret-tok-xyz");
  });

  it("throws NOT_FOUND for an unknown account", async () => {
    const { ctx } = setup();
    expect(() => ctx.commentService.previewCreate({ accountId: "missing", postId: "1", text: "hi" })).toThrow(
      expect.objectContaining({ code: "NOT_FOUND" }),
    );
    await expect(
      ctx.commentService.reply({ accountId: "missing", commentId: "1", text: "hi", confirmationToken: "t" }),
    ).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });

  it("throws NOT_IMPLEMENTED for a platform without comment support", async () => {
    const { ctx, accountId } = setup({}, false);
    expect(() => ctx.commentService.previewCreate({ accountId, postId: "1", text: "hi" })).toThrow(
      expect.objectContaining({ code: "NOT_IMPLEMENTED" }),
    );
    await expect(
      ctx.commentService.reply({ accountId, commentId: "1", text: "hi", confirmationToken: "t" }),
    ).rejects.toMatchObject({
      code: "NOT_IMPLEMENTED",
    });
  });

  it("validates comment text and target ids before preview and send", async () => {
    const { ctx, accountId, comments } = setup();
    expect(() => ctx.commentService.previewCreate({ accountId, postId: "bad-post", text: "   " })).toThrow(
      expect.objectContaining({
        code: "INVALID_INPUT",
        message: expect.stringMatching(/bad post id.*empty/s),
      }),
    );
    await expect(
      ctx.commentService.reply({ accountId, commentId: "bad-comment", text: "hi", confirmationToken: "t" }),
    ).rejects.toMatchObject({
      code: "INVALID_INPUT",
      message: expect.stringContaining("bad comment id"),
    });
    expect(comments.createComment).not.toHaveBeenCalled();
    expect(comments.replyComment).not.toHaveBeenCalled();
  });

  it("does not write an audit entry when the platform rejects the comment", async () => {
    const { ctx, accountId } = setup({
      createComment: vi.fn(() => Promise.reject(new AppError("PLATFORM_REJECTED", "comments disabled"))),
      replyComment: vi.fn(() => Promise.reject(new AppError("AUTH_EXPIRED", "expired"))),
    });
    const cp = ctx.commentService.previewCreate({ accountId, postId: "123", text: "hello" });
    await expect(
      ctx.commentService.create({
        accountId,
        postId: "123",
        text: "hello",
        confirmationToken: cp.confirmationToken,
      }),
    ).rejects.toMatchObject({
      code: "PLATFORM_REJECTED",
    });
    const rp = ctx.commentService.previewReply({ accountId, commentId: "456", text: "hello" });
    await expect(
      ctx.commentService.reply({
        accountId,
        commentId: "456",
        text: "hello",
        confirmationToken: rp.confirmationToken,
      }),
    ).rejects.toMatchObject({
      code: "AUTH_EXPIRED",
    });
    expect(ctx.audit.recent()).toHaveLength(0);
  });
});
