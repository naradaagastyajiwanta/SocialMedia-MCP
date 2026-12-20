import { describe, expect, it } from "vitest";
import { AppError } from "../../src/core/errors.js";
import { fakeAdapter, testContext } from "../helpers/context.js";

function setup(adapters = [fakeAdapter("instagram")]) {
  const ctx = testContext(adapters);
  const acc = (platform: string, handle: string, externalId = handle) =>
    ctx.accounts.save({ platform, handle, externalId, accessToken: `tok-${handle}` });
  const draftFor = (...ids: string[]) =>
    ctx.draftService.create({ accountIds: ids, caption: "hello", media: [], options: {} });
  return { ctx, acc, draftFor };
}

describe("draftService.create", () => {
  it("creates a draft and audits it", () => {
    const { ctx, acc, draftFor } = setup();
    const d = draftFor(acc("instagram", "@a"));
    expect(d.status).toBe("draft");
    expect(ctx.audit.recent()[0]?.action).toBe("create_draft");
  });

  it("de-duplicates repeated account ids", () => {
    const { acc, draftFor } = setup();
    const id = acc("instagram", "@a");
    expect(draftFor(id, id).accountIds).toEqual([id]);
  });

  it("rejects unknown accounts and unsupported platforms, listing every problem", () => {
    const { acc, draftFor } = setup();
    const tt = acc("tiktok", "@t");
    expect(() => draftFor("nope", tt)).toThrow(/Unknown account nope[\s\S]*tiktok is not supported/);
  });

  it("surfaces platform validation problems before anything is stored", () => {
    const { ctx, acc, draftFor } = setup([fakeAdapter("instagram", undefined, () => ["needs an image"])]);
    expect(() => draftFor(acc("instagram", "@a"))).toThrow(/instagram\/@a: needs an image/);
    expect(ctx.drafts.list()).toHaveLength(0);
  });
});

describe("publishService", () => {
  it("preview publishes nothing", () => {
    const ig = fakeAdapter("instagram");
    const { ctx, acc, draftFor } = setup([ig]);
    const d = draftFor(acc("instagram", "@a"));
    expect(ctx.publishService.preview(d.id)).toMatchObject({
      preview: true,
      willPostTo: ["instagram/@a"],
      caption: "hello",
    });
    expect(ig.calls).toBe(0);
    expect(ctx.drafts.get(d.id)?.status).toBe("draft");
  });

  it("publishes, passes the decrypted token to the adapter, and audits", async () => {
    let seenToken = "";
    const ig = fakeAdapter("instagram", ({ accessToken }) => {
      seenToken = accessToken;
      return Promise.resolve({ ok: true, postId: "p1" });
    });
    const { ctx, acc, draftFor } = setup([ig]);
    const id = acc("instagram", "@a");
    const done = await ctx.publishService.publish(draftFor(id).id);
    expect(done.status).toBe("published");
    expect(done.results[id]).toEqual({ ok: true, postId: "p1" });
    expect(seenToken).toBe("tok-@a");
    expect(ctx.audit.recent()[0]?.action).toBe("publish_draft");
  });

  it("refuses to publish twice", async () => {
    const ig = fakeAdapter("instagram");
    const { ctx, acc, draftFor } = setup([ig]);
    const d = draftFor(acc("instagram", "@a"));
    await ctx.publishService.publish(d.id);
    await expect(ctx.publishService.publish(d.id)).rejects.toMatchObject({ code: "CONFLICT" });
    expect(ig.calls).toBe(1);
  });

  it("rejects a concurrent publish while one is in flight", async () => {
    let release: () => void = () => undefined;
    const slow = fakeAdapter("instagram", () => new Promise((r) => (release = () => r({ ok: true }))));
    const { ctx, acc, draftFor } = setup([slow]);
    const d = draftFor(acc("instagram", "@a"));
    const first = ctx.publishService.publish(d.id);
    await expect(ctx.publishService.publish(d.id)).rejects.toMatchObject({ code: "CONFLICT" });
    release();
    expect((await first).status).toBe("published");
    expect(slow.calls).toBe(1);
  });

  it("marks the draft failed when an adapter throws, with a safe message", async () => {
    const bad = fakeAdapter("instagram", () => Promise.reject(new AppError("AUTH_EXPIRED", "reconnect the account")));
    const { ctx, acc, draftFor } = setup([bad]);
    const id = acc("instagram", "@a");
    const done = await ctx.publishService.publish(draftFor(id).id);
    expect(done.status).toBe("failed");
    expect(done.results[id]).toEqual({ ok: false, error: "reconnect the account" });
  });

  it("hides unexpected error details from the user", async () => {
    const bad = fakeAdapter("instagram", () => Promise.reject(new Error("db password=hunter2")));
    const { ctx, acc, draftFor } = setup([bad]);
    const done = await ctx.publishService.publish(draftFor(acc("instagram", "@a")).id);
    expect(JSON.stringify(done.results)).not.toContain("hunter2");
  });

  it("on retry, skips accounts that already succeeded (no duplicate post)", async () => {
    let youtubeUp = false;
    const ig = fakeAdapter("instagram");
    const yt = fakeAdapter("youtube", () => Promise.resolve(youtubeUp ? { ok: true } : { ok: false, error: "quota" }));
    const { ctx, acc, draftFor } = setup([ig, yt]);
    const d = draftFor(acc("instagram", "@a"), acc("youtube", "@y"));

    expect((await ctx.publishService.publish(d.id)).status).toBe("failed");
    youtubeUp = true;
    expect((await ctx.publishService.publish(d.id)).status).toBe("published");
    expect(ig.calls).toBe(1);
    expect(yt.calls).toBe(2);
  });

  it("reports unknown drafts, cancelled drafts, and vanished accounts", async () => {
    const { ctx, acc, draftFor } = setup();
    await expect(ctx.publishService.publish("nope")).rejects.toMatchObject({ code: "NOT_FOUND" });
    const cancelled = draftFor(acc("instagram", "@a"));
    ctx.drafts.update(cancelled.id, { status: "cancelled" });
    await expect(ctx.publishService.publish(cancelled.id)).rejects.toMatchObject({ code: "CONFLICT" });
    // a draft pointing at an account id that no longer exists
    const ghost = ctx.drafts.create({ accountIds: ["ghost"], caption: "x", media: [], options: {} });
    expect(() => ctx.publishService.preview(ghost.id)).toThrow(/no longer exist/);
  });

  it("persists each account result incrementally before moving to the next account", async () => {
    let seenBeforeSecond: unknown;
    const { ctx, acc, draftFor } = setup([
      fakeAdapter("instagram", () => Promise.resolve({ ok: true, postId: "ig-ok" })),
      fakeAdapter("youtube", () => {
        seenBeforeSecond = ctx.drafts.list()[0]?.results;
        return Promise.resolve({ ok: false, error: "quota" });
      }),
    ]);
    const igId = acc("instagram", "@a");
    const ytId = acc("youtube", "@y");
    await ctx.publishService.publish(draftFor(igId, ytId).id);
    expect(seenBeforeSecond).toEqual({ [igId]: { ok: true, postId: "ig-ok" } });
  });
});
