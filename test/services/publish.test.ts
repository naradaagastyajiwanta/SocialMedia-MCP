import { describe, expect, it } from "vitest";
import { AppError } from "../../src/core/errors.js";
import { fakeAdapter, testContext } from "../helpers/context.js";

function setup(adapters = [fakeAdapter("instagram")]) {
  const ctx = testContext(adapters);
  const acc = (platform: string, handle: string, externalId = handle) =>
    ctx.accounts.save({ platform, handle, externalId, accessToken: `tok-${handle}` });
  const draftFor = (...ids: string[]) =>
    ctx.draftService.create({ accountIds: ids, caption: "hello", media: [], options: {} });
  const publishWithPreview = async (draftId: string) => {
    const p = ctx.publishService.preview(draftId);
    return ctx.publishService.publish(draftId, p.confirmationToken);
  };
  return { ctx, acc, draftFor, publishWithPreview };
}

describe("draftService.create and lifecycle", () => {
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

  it("supports per-platform overrides so conflicting options coexist in one draft", async () => {
    const seen: Record<string, { caption: string; options: Record<string, unknown> }> = {};
    const { ctx, acc, publishWithPreview } = setup([
      fakeAdapter(
        "youtube",
        ({ draft }) => {
          seen["youtube"] = { caption: draft.caption, options: draft.options };
          return Promise.resolve({ ok: true, postId: "yt1" });
        },
        (c) => (["private", "unlisted", "public"].includes(String(c.options["privacy"])) ? [] : ["bad yt privacy"]),
      ),
      fakeAdapter(
        "tiktok",
        ({ draft }) => {
          seen["tiktok"] = { caption: draft.caption, options: draft.options };
          return Promise.resolve({ ok: true, postId: "tt1" });
        },
        (c) => (["SELF_ONLY", "PUBLIC_TO_EVERYONE"].includes(String(c.options["privacy"])) ? [] : ["bad tt privacy"]),
      ),
    ]);
    const yt = acc("youtube", "@yt");
    const tt = acc("tiktok", "@tt");
    const d = ctx.draftService.create({
      accountIds: [yt, tt],
      caption: "default",
      media: [],
      options: {},
      overrides: {
        youtube: { caption: "YT title", options: { privacy: "private" } },
        tiktok: { options: { privacy: "SELF_ONLY" } },
      },
    });
    const preview = ctx.publishService.preview(d.id);
    expect(preview.resolvedTargets).toEqual([
      { account: "youtube/@yt", caption: "YT title", options: { privacy: "private" } },
      { account: "tiktok/@tt", caption: "default", options: { privacy: "SELF_ONLY" } },
    ]);
    await publishWithPreview(d.id);
    expect(seen).toEqual({
      youtube: { caption: "YT title", options: { privacy: "private" } },
      tiktok: { caption: "default", options: { privacy: "SELF_ONLY" } },
    });
  });

  it("supports get, update, duplicate, cancel, delete, and cursor pagination", () => {
    const { ctx, acc, draftFor } = setup();
    const id = acc("instagram", "@a");
    const d1 = draftFor(id);
    const updated = ctx.draftService.update(d1.id, { caption: "edited" });
    expect(updated.caption).toBe("edited");
    const copy = ctx.draftService.duplicate(d1.id);
    expect(copy.id).not.toBe(d1.id);
    expect(copy.caption).toBe("edited");

    const page1 = ctx.drafts.listPage({ limit: 1 });
    expect(page1.items).toHaveLength(1);
    expect(page1.nextCursor).toBeDefined();
    const page2 = ctx.drafts.listPage({ limit: 1, cursor: page1.nextCursor });
    expect(page2.items).toHaveLength(1);
    expect(page2.items[0]?.id).not.toBe(page1.items[0]?.id);

    expect(ctx.draftService.cancel(d1.id).status).toBe("cancelled");
    expect(() => ctx.draftService.update(d1.id, { caption: "x" })).toThrow(/cannot be edited/);
    expect(ctx.draftService.remove(d1.id)).toEqual({ deleted: d1.id });
    expect(() => ctx.draftService.get(d1.id)).toThrow(/not found/);
  });
});

describe("publishService", () => {
  it("preview publishes nothing and returns a confirmationToken", () => {
    const ig = fakeAdapter("instagram");
    const { ctx, acc, draftFor } = setup([ig]);
    const d = draftFor(acc("instagram", "@a"));
    const p = ctx.publishService.preview(d.id);
    expect(p).toMatchObject({
      preview: true,
      willPostTo: ["instagram/@a"],
      caption: "hello",
    });
    expect(p.confirmationToken).toMatch(/^[0-9a-f]{48}$/);
    expect(ig.calls).toBe(0);
    expect(ctx.drafts.get(d.id)?.status).toBe("draft");
  });

  it("rejects publishing without a valid confirmation token or after draft edit", async () => {
    const ig = fakeAdapter("instagram");
    const { ctx, acc, draftFor } = setup([ig]);
    const d = draftFor(acc("instagram", "@a"));
    await expect(ctx.publishService.publish(d.id, "")).rejects.toMatchObject({ code: "INVALID_INPUT" });
    await expect(ctx.publishService.publish(d.id, "forged")).rejects.toMatchObject({ code: "INVALID_INPUT" });
    const p = ctx.publishService.preview(d.id);
    ctx.draftService.update(d.id, { caption: "tampered after preview" });
    // Editing invalidates the old token immediately even within the same Unix second.
    await expect(ctx.publishService.publish(d.id, p.confirmationToken)).rejects.toMatchObject({
      code: "INVALID_INPUT",
    });
    const fresh = ctx.publishService.preview(d.id);
    expect((await ctx.publishService.publish(d.id, fresh.confirmationToken)).status).toBe("published");
    await expect(ctx.publishService.publish(d.id, fresh.confirmationToken)).rejects.toMatchObject({ code: "CONFLICT" });
    expect(ig.calls).toBe(1);
  });

  it("publishes, passes the decrypted token to the adapter, and audits", async () => {
    let seenToken = "";
    const ig = fakeAdapter("instagram", ({ accessToken }) => {
      seenToken = accessToken;
      return Promise.resolve({ ok: true, postId: "p1" });
    });
    const { ctx, acc, draftFor, publishWithPreview } = setup([ig]);
    const id = acc("instagram", "@a");
    const done = await publishWithPreview(draftFor(id).id);
    expect(done.status).toBe("published");
    expect(done.results[id]).toEqual({ ok: true, postId: "p1" });
    expect(seenToken).toBe("tok-@a");
    expect(ctx.audit.recent()[0]?.action).toBe("publish_draft");
  });

  it("supports async publish jobs and status polling", async () => {
    let started: () => void = () => undefined;
    const isStarted = new Promise<void>((r) => (started = r));
    let release: () => void = () => undefined;
    const slow = fakeAdapter(
      "instagram",
      () =>
        new Promise((r) => {
          started();
          release = () => r({ ok: true, postId: "p9" });
        }),
    );
    const { ctx, acc, draftFor } = setup([slow]);
    const d = draftFor(acc("instagram", "@a"));
    const p = ctx.publishService.preview(d.id);
    const accepted = ctx.publishService.publishAsync(d.id, p.confirmationToken);
    expect(accepted).toMatchObject({ draftId: d.id, status: "publishing", async: true });
    expect(ctx.publishService.status(d.id).inFlight).toBe(true);
    await isStarted;
    release();
    await ctx.publishService.waitAll();
    expect(ctx.publishService.status(d.id)).toMatchObject({ status: "published", inFlight: false });
  });

  it("refuses to publish twice", async () => {
    const ig = fakeAdapter("instagram");
    const { ctx, acc, draftFor, publishWithPreview } = setup([ig]);
    const d = draftFor(acc("instagram", "@a"));
    const p = ctx.publishService.preview(d.id);
    await ctx.publishService.publish(d.id, p.confirmationToken);
    await expect(publishWithPreview(d.id)).rejects.toMatchObject({ code: "CONFLICT" });
    expect(ig.calls).toBe(1);
  });

  it("rejects a concurrent publish while one is in flight", async () => {
    let release: () => void = () => undefined;
    const slow = fakeAdapter("instagram", () => new Promise((r) => (release = () => r({ ok: true }))));
    const { ctx, acc, draftFor } = setup([slow]);
    const d = draftFor(acc("instagram", "@a"));
    const p1 = ctx.publishService.preview(d.id);
    const p2 = ctx.publishService.preview(d.id);
    const first = ctx.publishService.publish(d.id, p1.confirmationToken);
    await expect(ctx.publishService.publish(d.id, p2.confirmationToken)).rejects.toMatchObject({ code: "CONFLICT" });
    release();
    expect((await first).status).toBe("published");
    expect(slow.calls).toBe(1);
  });

  it("marks the draft failed when an adapter throws, with a safe message", async () => {
    const bad = fakeAdapter("instagram", () => Promise.reject(new AppError("AUTH_EXPIRED", "reconnect the account")));
    const { acc, draftFor, publishWithPreview } = setup([bad]);
    const id = acc("instagram", "@a");
    const done = await publishWithPreview(draftFor(id).id);
    expect(done.status).toBe("failed");
    expect(done.results[id]).toEqual({ ok: false, error: "reconnect the account" });
  });

  it("hides unexpected error details from the user", async () => {
    const bad = fakeAdapter("instagram", () => Promise.reject(new Error("db password=hunter2")));
    const { acc, draftFor, publishWithPreview } = setup([bad]);
    const done = await publishWithPreview(draftFor(acc("instagram", "@a")).id);
    expect(JSON.stringify(done.results)).not.toContain("hunter2");
  });

  it("on retry, skips accounts that already succeeded (no duplicate post)", async () => {
    let youtubeUp = false;
    const ig = fakeAdapter("instagram");
    const yt = fakeAdapter("youtube", () => Promise.resolve(youtubeUp ? { ok: true } : { ok: false, error: "quota" }));
    const { acc, draftFor, publishWithPreview } = setup([ig, yt]);
    const d = draftFor(acc("instagram", "@a"), acc("youtube", "@y"));

    expect((await publishWithPreview(d.id)).status).toBe("failed");
    youtubeUp = true;
    expect((await publishWithPreview(d.id)).status).toBe("published");
    expect(ig.calls).toBe(1);
    expect(yt.calls).toBe(2);
  });

  it("reports unknown drafts, cancelled drafts, and vanished accounts", async () => {
    const { ctx, acc, draftFor } = setup();
    await expect(ctx.publishService.publish("nope", "t")).rejects.toMatchObject({ code: "NOT_FOUND" });
    const cancelled = draftFor(acc("instagram", "@a"));
    ctx.drafts.update(cancelled.id, { status: "cancelled" });
    await expect(ctx.publishService.publish(cancelled.id, "t")).rejects.toMatchObject({ code: "CONFLICT" });
    // a draft pointing at an account id that no longer exists
    const ghost = ctx.drafts.create({ accountIds: ["ghost"], caption: "x", media: [], options: {} });
    expect(() => ctx.publishService.preview(ghost.id)).toThrow(/no longer exist/);
  });

  it("persists each account result incrementally before moving to the next account", async () => {
    let seenBeforeSecond: unknown;
    const { ctx, acc, draftFor, publishWithPreview } = setup([
      fakeAdapter("instagram", () => Promise.resolve({ ok: true, postId: "ig-ok" })),
      fakeAdapter("youtube", () => {
        seenBeforeSecond = ctx.drafts.list()[0]?.results;
        return Promise.resolve({ ok: false, error: "quota" });
      }),
    ]);
    const igId = acc("instagram", "@a");
    const ytId = acc("youtube", "@y");
    await publishWithPreview(draftFor(igId, ytId).id);
    expect(seenBeforeSecond).toEqual({ [igId]: { ok: true, postId: "ig-ok" } });
  });
});
