import { describe, expect, it, vi } from "vitest";
import { fakeAdapter, testContext } from "../helpers/context.js";

describe("analyticsService and connectBluesky", () => {
  it("captures snapshots, computes cross-platform deltas, best times, and unanswered comments", async () => {
    let views = 100;
    const ctx = testContext([
      fakeAdapter(
        "instagram",
        () => Promise.resolve({ ok: true, postId: "ig1" }),
        () => [],
        {
          read: {
            getProfile: () => Promise.resolve({ handle: "@owner" }),
            listPosts: () =>
              Promise.resolve([
                { id: "ig1", mediaType: "REELS", postedAt: "2026-12-10T10:00:00Z", likes: 20, comments: 5 },
              ]),
            getPostInsights: () =>
              Promise.resolve([
                { name: "views", value: views },
                { name: "likes", value: 20 },
              ]),
            listComments: () =>
              Promise.resolve([
                { id: "c1", text: "Need reply", username: "viewer" },
                {
                  id: "c2",
                  text: "Already answered",
                  username: "fan",
                  replies: [{ id: "r1", text: "Thx", username: "owner" }],
                },
                { id: "c3", text: "My own", username: "owner" },
              ]),
          },
        },
      ),
    ]);

    const accId = ctx.accounts.save({ platform: "instagram", handle: "@owner", externalId: "1", accessToken: "tok" });
    const d = ctx.draftService.create({ accountIds: [accId], caption: "hi", media: [], options: {} });
    await ctx.publishService.publish(d.id, ctx.publishService.preview(d.id).confirmationToken);

    const snap = await ctx.analyticsService.captureSnapshot({ draftId: d.id });
    expect("captured" in snap && snap.captured).toHaveLength(1);

    views = 150;
    const summary = await ctx.analyticsService.crossPlatformSummary({ draftId: d.id });
    expect(summary.posts?.[0]?.deltaSinceLastSnapshot).toMatchObject({ views: 50, likes: 0 });

    const best = await ctx.analyticsService.bestTimes({ accountId: accId, timezone: "UTC" });
    expect(best.topWindows[0]).toMatchObject({ avgEngagement: 25, posts: 1 });

    const unanswered = await ctx.analyticsService.unansweredComments({ accountIds: [accId] });
    expect(unanswered.count).toBe(1);
    expect(unanswered.items[0]?.commentId).toBe("c1");
  });

  it("connects Bluesky without storing or auditing the app password and rejects private service URLs", async () => {
    const login = vi.fn(() =>
      Promise.resolve({
        externalId: "did:plc:1",
        handle: "@u.bsky.social",
        accessToken: "jwt-a",
        refreshToken: "jwt-r",
        expiresAt: null,
        meta: { serviceUrl: "https://bsky.social" },
      }),
    );
    const ctx = testContext();
    await expect(
      ctx.accountService.connectBluesky({ identifier: "u", appPassword: "pw", serviceUrl: "http://127.0.0.1" }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });

    // Create a context directly with a mocked bluesky adapter carrying login()
    const bsky = Object.assign(fakeAdapter("bluesky"), { login });
    const ctx2 = testContext([bsky]);
    await expect(
      ctx2.accountService.connectBluesky({ identifier: "u", appPassword: "pw", serviceUrl: "http://127.0.0.1" }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
    expect(login).not.toHaveBeenCalled();
    const connected = await ctx2.accountService.connectBluesky({
      identifier: "u.bsky.social",
      appPassword: "SUPER-SECRET-APP-PW",
    });
    expect(connected.handle).toBe("@u.bsky.social");
    expect(JSON.stringify(ctx2.audit.recent())).not.toContain("SUPER-SECRET-APP-PW");
    expect(JSON.stringify(ctx2.accounts.list())).not.toContain("SUPER-SECRET-APP-PW");
  });
});
