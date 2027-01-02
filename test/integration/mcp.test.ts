import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import { buildServer } from "../../src/mcp/server.js";
import { fakeAdapter, testContext } from "../helpers/context.js";

async function connect(adapter = fakeAdapter("instagram")) {
  const ctx = testContext([adapter]);
  const accountId = ctx.accounts.save({
    platform: "instagram",
    handle: "@a",
    externalId: "1",
    accessToken: "secret-token-123",
  });
  const server = buildServer(ctx);
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "0" });
  await Promise.all([server.connect(a), client.connect(b)]);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await client.callTool({ name, arguments: args });
    const text = (r.content as { text: string }[])[0]?.text ?? "";
    return {
      isError: Boolean(r.isError),
      text,
      structuredContent: r.structuredContent,
      json: () => JSON.parse(text) as Record<string, unknown>,
    };
  };
  return { call, accountId, adapter, client };
}

describe("MCP tools", () => {
  it("exposes exactly the documented tools", async () => {
    const { client } = await connect();
    const names = (await client.listTools()).tools.map((t) => t.name).sort();
    expect(names).toEqual([
      "cancel_draft",
      "cancel_scheduled",
      "capture_post_snapshot",
      "connect_account",
      "connect_bluesky",
      "create_comment",
      "create_draft",
      "delete_draft",
      "delete_post",
      "disconnect_account",
      "duplicate_draft",
      "get_account_insights",
      "get_best_times",
      "get_cross_platform_summary",
      "get_draft",
      "get_post_insights",
      "get_profile_stats",
      "get_publish_status",
      "get_token_health",
      "get_video_retention",
      "list_accounts",
      "list_audit_log",
      "list_comments",
      "list_drafts",
      "list_posts",
      "list_scheduled",
      "list_unanswered_comments",
      "moderate_comment",
      "publish_draft",
      "reply_comment",
      "request_upload",
      "schedule_post",
      "set_account_preset",
      "update_draft",
      "update_post",
    ]);
  });

  it("exposes MCP resources, prompts, and structuredContent on object responses only", async () => {
    const { call, client, accountId } = await connect();

    // Array responses omit structuredContent; object responses include it.
    const accountsRes = await call("list_accounts");
    expect(accountsRes.structuredContent).toBeUndefined();
    const created = await call("create_draft", { account_ids: [accountId], caption: "hi" });
    expect(created.structuredContent).toMatchObject({ caption: "hi", status: "draft" });
    const draftId = String(created.json()["id"]);

    const resources = (await client.listResources()).resources.map((r) => r.uri);
    expect(resources).toEqual(
      expect.arrayContaining(["social://accounts", "social://platform-rules", "social://audit/recent"]),
    );
    const rules = await client.readResource({ uri: "social://platform-rules" });
    expect((rules.contents[0] as { text: string }).text).toContain("bluesky");
    const draftRes = await client.readResource({ uri: `social://drafts/${draftId}` });
    expect((draftRes.contents[0] as { text: string }).text).toContain(draftId);

    const prompts = (await client.listPrompts()).prompts.map((p) => p.name);
    expect(prompts).toEqual(expect.arrayContaining(["crosspost-video", "weekly-analytics-digest", "triage-comments"]));
    const p = await client.getPrompt({ name: "crosspost-video", arguments: { topic: "demo" } });
    expect(p.messages[0]?.content).toMatchObject({ type: "text" });
  });

  it("never returns a token", async () => {
    const { call } = await connect();
    expect((await call("list_accounts")).text).not.toContain("secret-token-123");
  });

  it("enforces the two-step disconnect flow end to end", async () => {
    const { call, accountId } = await connect();
    const preview = await call("disconnect_account", { account_id: accountId });
    const previewJson = preview.json();
    expect(previewJson).toMatchObject({ preview: true, willDisconnect: "instagram/@a" });
    expect(JSON.parse((await call("list_accounts")).text)).toHaveLength(1);

    expect((await call("disconnect_account", { account_id: accountId, confirm: true })).isError).toBe(true);
    const done = await call("disconnect_account", {
      account_id: accountId,
      confirm: true,
      confirmation_token: previewJson["confirmationToken"],
    });
    expect(done.json()).toEqual({ disconnected: "instagram/@a" });
    expect(JSON.parse((await call("list_accounts")).text)).toHaveLength(0);
    expect((await call("disconnect_account", { account_id: accountId, confirm: true })).text).toMatch(/^\[NOT_FOUND\]/);
  });

  it("enforces the two-step delete flow end to end", async () => {
    const counter = { removed: 0 };
    const { call, accountId } = await connect(
      fakeAdapter("instagram", undefined, undefined, {
        remove: () => {
          counter.removed++;
          return Promise.resolve();
        },
      }),
    );
    const adapter = counter;
    const id = String((await call("create_draft", { account_ids: [accountId], caption: "hi" })).json()["id"]);
    expect((await call("delete_post", { draft_id: id })).text).toMatch(/^\[NOT_FOUND\]/);
    const pubToken = (await call("publish_draft", { draft_id: id })).json()["confirmationToken"];
    await call("publish_draft", { draft_id: id, confirm: true, confirmation_token: pubToken });

    const preview = await call("delete_post", { draft_id: id });
    const delToken = preview.json()["confirmationToken"];
    expect(preview.json()["preview"]).toBe(true);
    expect(adapter.removed).toBe(0);

    const done = await call("delete_post", { draft_id: id, confirm: true, confirmation_token: delToken });
    expect(done.isError).toBe(false);
    expect(adapter.removed).toBe(1);
    expect((await call("delete_post", { draft_id: id, confirm: true })).isError).toBe(true);
    expect(adapter.removed).toBe(1);
  });

  it("enforces the two-step publish flow end to end", async () => {
    const { call, accountId, adapter } = await connect();
    const draft = (await call("create_draft", { account_ids: [accountId], caption: "hi" })).json();
    const id = String(draft["id"]);

    const preview = await call("publish_draft", { draft_id: id });
    const token = preview.json()["confirmationToken"];
    expect(preview.json()["preview"]).toBe(true);
    expect(adapter.calls).toBe(0);

    expect((await call("publish_draft", { draft_id: id, confirm: true })).isError).toBe(true);
    const published = await call("publish_draft", { draft_id: id, confirm: true, confirmation_token: token });
    expect(published.json()["status"]).toBe("published");
    expect(adapter.calls).toBe(1);

    const again = await call("publish_draft", { draft_id: id, confirm: true, confirmation_token: token });
    expect(again).toMatchObject({ isError: true });
    expect(again.text).toMatch(/^\[CONFLICT\]/);
    expect(adapter.calls).toBe(1);
  });

  it("returns readable errors instead of throwing", async () => {
    const { call } = await connect();
    const r = await call("create_draft", { account_ids: ["nope"], caption: "x" });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/\[INVALID_INPUT\].*Unknown account nope/s);
  });

  it("rejects invalid input via the schema", async () => {
    const { client } = await connect();
    const r = await client.callTool({ name: "create_draft", arguments: { account_ids: [], caption: "x" } });
    expect(r.isError).toBe(true);
  });

  it("reading from a platform without read support is a readable error, not a crash", async () => {
    const { call, accountId } = await connect();
    const r = await call("get_profile_stats", { account_id: accountId });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/^\[NOT_IMPLEMENTED\]/);
  });

  it("calls get_video_retention and reports NOT_IMPLEMENTED when unsupported", async () => {
    const { call, accountId } = await connect();
    const unsupported = await call("get_video_retention", { account_id: accountId, post_id: "vid1" });
    expect(unsupported.isError).toBe(true);
    expect(unsupported.text).toMatch(/^\[NOT_IMPLEMENTED\]/);

    const retention = {
      platform: "youtube",
      postId: "vid1",
      durationSeconds: 60,
      curveSupported: true,
      points: [{ position: 0.5, seconds: 30, watchPct: 72.5 }],
    };
    const withRetention = await connect(
      fakeAdapter("instagram", undefined, undefined, {
        read: {
          getProfile: () => Promise.resolve({ handle: "@yt" }),
          listPosts: () => Promise.resolve([]),
          getPostInsights: () => Promise.resolve([]),
          getVideoRetention: () => Promise.resolve(retention),
          listComments: () => Promise.resolve([]),
        },
      }),
    );
    const okRes = await withRetention.call("get_video_retention", {
      account_id: withRetention.accountId,
      post_id: "vid1",
    });
    expect(okRes.isError).toBe(false);
    expect(okRes.json()).toEqual(retention);
  });

  it("connect_account explains when the platform is not available", async () => {
    const { call } = await connect();
    const r = await call("connect_account", { platform: "instagram" });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/not available/);
  });

  it("enforces the two-step comment and reply flows end to end", async () => {
    const calls = { create: 0, reply: 0 };
    const { call, accountId } = await connect(
      fakeAdapter("instagram", undefined, undefined, {
        comments: {
          validate: (text) => (text.trim() ? [] : ["empty"]),
          createComment: () => {
            calls.create++;
            return Promise.resolve({ id: "c1" });
          },
          replyComment: () => {
            calls.reply++;
            return Promise.resolve({ id: "r1" });
          },
        },
      }),
    );

    const cPreview = await call("create_comment", { account_id: accountId, post_id: "123", text: "Hello" });
    const cToken = cPreview.json()["confirmationToken"];
    expect(cPreview.json()).toMatchObject({
      preview: true,
      willComment: { account: "instagram/@a", postId: "123", text: "Hello" },
    });
    expect(calls.create).toBe(0);

    const cDone = await call("create_comment", {
      account_id: accountId,
      post_id: "123",
      text: "Hello",
      confirm: true,
      confirmation_token: cToken,
    });
    expect(cDone.isError).toBe(false);
    expect(cDone.json()).toMatchObject({ ok: true, id: "c1", postId: "123" });
    expect(calls.create).toBe(1);

    const rPreview = await call("reply_comment", { account_id: accountId, comment_id: "456", text: "Thanks!" });
    const rToken = rPreview.json()["confirmationToken"];
    expect(rPreview.json()).toMatchObject({
      preview: true,
      willReply: { account: "instagram/@a", commentId: "456", text: "Thanks!" },
    });
    expect(calls.reply).toBe(0);

    const rDone = await call("reply_comment", {
      account_id: accountId,
      comment_id: "456",
      text: "Thanks!",
      confirm: true,
      confirmation_token: rToken,
    });
    expect(rDone.isError).toBe(false);
    expect(rDone.json()).toMatchObject({ ok: true, id: "r1", parentCommentId: "456" });
    expect(calls.reply).toBe(1);
  });

  it("commenting on a platform without comment support returns NOT_IMPLEMENTED", async () => {
    const { call, accountId } = await connect();
    expect((await call("create_comment", { account_id: accountId, post_id: "1", text: "hi" })).text).toMatch(
      /^\[NOT_IMPLEMENTED\]/,
    );
    expect((await call("reply_comment", { account_id: accountId, comment_id: "1", text: "hi" })).text).toMatch(
      /^\[NOT_IMPLEMENTED\]/,
    );
  });

  it("read tools validate their input", async () => {
    const { client, accountId } = await connect();
    const r = await client.callTool({ name: "list_posts", arguments: { account_id: accountId, limit: 500 } });
    expect(r.isError).toBe(true);
  });
});
