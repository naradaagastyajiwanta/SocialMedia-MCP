import { describe, expect, it, vi } from "vitest";
import { createMediaService } from "../../src/services/media.service.js";
import { createSchedulerService } from "../../src/services/scheduler.service.js";
import { createAuditRepo } from "../../src/store/audit.repo.js";
import { createConfirmationsRepo } from "../../src/store/confirmations.repo.js";
import { openDb } from "../../src/store/db.js";
import { createDraftsRepo } from "../../src/store/drafts.repo.js";
import { createAccountsRepo } from "../../src/store/accounts.repo.js";
import { createUploadsRepo } from "../../src/store/uploads.repo.js";
import { createCrypto } from "../../src/core/crypto.js";
import { createPublishService } from "../../src/services/publish.service.js";
import { createTokenService } from "../../src/services/token.service.js";
import { fakeAdapter, newKey, silentLogger, testContext } from "../helpers/context.js";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";

const NOW = 1_800_000_000;
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypisom"), Buffer.alloc(64, 1)]);

describe("schedulerService", () => {
  it("schedules with confirmation token, extends local media TTL, cancels, and publishes due drafts once", async () => {
    let clock = NOW;
    const db = openDb(":memory:");
    const accounts = createAccountsRepo(db, createCrypto(newKey()));
    const drafts = createDraftsRepo(db);
    const audit = createAuditRepo(db);
    const confirmations = createConfirmationsRepo(db, () => clock);
    const uploads = createUploadsRepo(db, () => clock);
    const mediaService = createMediaService({
      uploads,
      audit,
      dir: mkdtempSync(join(tmpdir(), "social-sched-")),
      maxBytes: 10000,
      retentionSeconds: 3600,
      publicBaseUrl: "https://social.example.com",
      now: () => clock,
    });
    const ig = fakeAdapter("instagram");
    const adapters = { instagram: ig };
    const tokens = createTokenService({ accounts, adapters, audit, logger: silentLogger, now: () => clock });
    const publishService = createPublishService({
      accounts,
      drafts,
      audit,
      adapters,
      logger: silentLogger,
      tokens,
      confirmations,
    });
    const webhookSend = vi.fn(() => Promise.resolve());
    const scheduler = createSchedulerService({
      accounts,
      drafts,
      audit,
      confirmations,
      mediaService,
      publishService,
      logger: silentLogger,
      webhook: { send: webhookSend },
      now: () => clock,
    });

    const accId = accounts.save({ platform: "instagram", handle: "@s", externalId: "1", accessToken: "t" });
    const up = mediaService.requestUpload("v.mp4");
    await mediaService.receive(up.uploadUrl.split("/upload/")[1]!, Readable.from([MP4]));
    const draft = drafts.create({
      accountIds: [accId],
      caption: "future",
      media: [{ url: up.publicUrl, type: "video" }],
      options: {},
    });

    const target = NOW + 3 * 86_400;
    const preview = scheduler.previewSchedule({ draftId: draft.id, scheduledAt: target, timezone: "Asia/Jakarta" });
    expect(preview.localTime).toContain("Asia/Jakarta");
    expect(() =>
      scheduler.schedule({
        draftId: draft.id,
        scheduledAt: target,
        timezone: "Asia/Jakarta",
        confirmationToken: "bad",
      }),
    ).toThrow();

    const scheduled = scheduler.schedule({
      draftId: draft.id,
      scheduledAt: target,
      timezone: "Asia/Jakarta",
      confirmationToken: preview.confirmationToken,
    });
    expect(scheduled.status).toBe("scheduled");

    // Local media must still be servable at target publish time (beyond original 1h retention).
    clock = target;
    expect(mediaService.locate(up.publicUrl.split("/media/")[1]!)).toBeDefined();

    // Tick publishes due draft once and fires webhook.
    expect(await scheduler.tick(clock)).toEqual({ processed: 1, succeeded: 1, failed: 0 });
    expect(ig.calls).toBe(1);
    expect(webhookSend).toHaveBeenCalledWith(
      "scheduled_publish_succeeded",
      expect.objectContaining({ draftId: draft.id }),
    );
    expect(await scheduler.tick(clock)).toEqual({ processed: 0, succeeded: 0, failed: 0 });
    expect(ig.calls).toBe(1);

    // Cancel check on another scheduled draft.
    const d2 = drafts.create({ accountIds: [accId], caption: "c", media: [], options: {} });
    const p2 = scheduler.previewSchedule({ draftId: d2.id, scheduledAt: clock + 3600 });
    scheduler.schedule({ draftId: d2.id, scheduledAt: clock + 3600, confirmationToken: p2.confirmationToken });
    expect(scheduler.list()).toHaveLength(1);
    expect(scheduler.cancel(d2.id).status).toBe("draft");
    expect(scheduler.list()).toHaveLength(0);
  });
});

describe("health, presets, updatePost and comment moderation", () => {
  it("reports token health, stores presets, updates posts and moderates comments with confirmation tokens", async () => {
    const updatePost = vi.fn(() => Promise.resolve({ ok: true as const, postId: "yt1", url: "https://youtu.be/yt1" }));
    const hideComment = vi.fn(() => Promise.resolve());
    const deleteComment = vi.fn(() => Promise.resolve());
    const getPublishingLimit = vi.fn(() => Promise.resolve({ usage: 2, total: 100, durationSeconds: 86_400 }));
    const ctx = testContext([
      fakeAdapter(
        "youtube",
        () => Promise.resolve({ ok: true, postId: "yt1" }),
        () => [],
        {
          updatePost,
          read: {
            getProfile: () => Promise.resolve({ handle: "@yt" }),
            listPosts: () => Promise.resolve([]),
            getPostInsights: () => Promise.resolve([]),
            listComments: () => Promise.resolve([]),
            getPublishingLimit,
          },
          comments: {
            validate: () => [],
            createComment: () => Promise.resolve({ id: "c1" }),
            replyComment: () => Promise.resolve({ id: "r1" }),
            hideComment,
            deleteComment,
          },
        },
      ),
    ]);

    const accId = ctx.accounts.save({
      platform: "youtube",
      handle: "@yt",
      externalId: "UC1",
      accessToken: "tok",
      expiresAt: Math.floor(Date.now() / 1000) + 86_400,
    });
    const health = await ctx.healthService.tokenHealth({ checkQuotas: true });
    expect(health.summary.total).toBe(1);
    expect(health.accounts[0]?.publishingQuota).toEqual({ usage: 2, total: 100, durationSeconds: 86_400 });

    const presetAcc = ctx.accountService.setPreset(accId, {
      brand: "Main",
      timezone: "Asia/Jakarta",
      defaultOptions: { privacy: "private" },
    });
    expect(presetAcc.preset?.brand).toBe("Main");

    const up = ctx.updatePostService.preview({ accountId: accId, postId: "yt1", title: "New Title" });
    await expect(
      ctx.updatePostService.update({ accountId: accId, postId: "yt1", title: "New Title", confirmationToken: "bad" }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
    expect(
      await ctx.updatePostService.update({
        accountId: accId,
        postId: "yt1",
        title: "New Title",
        confirmationToken: up.confirmationToken,
      }),
    ).toMatchObject({ ok: true, postId: "yt1" });
    expect(updatePost).toHaveBeenCalledTimes(1);

    const hp = ctx.commentService.previewModerate({ accountId: accId, commentId: "c1", action: "hide" });
    await ctx.commentService.moderate({
      accountId: accId,
      commentId: "c1",
      action: "hide",
      confirmationToken: hp.confirmationToken,
    });
    expect(hideComment).toHaveBeenCalledWith(expect.objectContaining({ commentId: "c1", hide: true }));

    const dp = ctx.commentService.previewModerate({ accountId: accId, commentId: "c1", action: "delete" });
    await ctx.commentService.moderate({
      accountId: accId,
      commentId: "c1",
      action: "delete",
      confirmationToken: dp.confirmationToken,
    });
    expect(deleteComment).toHaveBeenCalledWith(expect.objectContaining({ commentId: "c1" }));

    expect(ctx.audit.recent(10, "moderate_comment")).toHaveLength(2);
  });
});
