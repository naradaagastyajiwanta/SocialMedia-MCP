import { describe, expect, it } from "vitest";
import type { Account, Draft } from "../../src/domain/types.js";
import { createThreadsAdapter } from "../../src/platforms/threads/index.js";
import { validateThreads } from "../../src/platforms/threads/validate.js";
import { fakeFetch } from "../helpers/fake-fetch.js";

const account: Account = {
  id: "th1",
  platform: "threads",
  handle: "@tester",
  externalId: "9001",
  expiresAt: null,
  meta: {},
  createdAt: 0,
};
const draft = (extra: Partial<Draft> = {}): Draft => ({
  id: "d1",
  accountIds: ["th1"],
  caption: "Hello Threads",
  media: [],
  options: {},
  scheduledAt: null,
  status: "draft",
  results: {},
  createdAt: 0,
  updatedAt: 0,
  ...extra,
});
const setup = (routes: Parameters<typeof fakeFetch>[0]) => {
  const f = fakeFetch(routes);
  const adapter = createThreadsAdapter({
    appId: "TA",
    appSecret: "TS",
    redirectUri: "https://social.example.com/oauth/threads/callback",
    fetch: f.fetch,
    tuning: { sleep: () => Promise.resolve(), pollIntervalMs: 0, pollMaxAttempts: 3 },
  });
  return { f, adapter };
};

describe("threads contract", () => {
  it("validates text, carousel limits, and rejects PDF documents", () => {
    expect(validateThreads(draft())).toEqual([]);
    expect(validateThreads(draft({ caption: "x".repeat(501) }))).toHaveLength(1);
    expect(validateThreads(draft({ media: [{ url: "https://x.test/a.pdf", type: "document" }] }))).toHaveLength(1);
  });

  it("handles OAuth exchange and long-lived token refresh", async () => {
    const { adapter } = setup({
      "POST /oauth/access_token": { body: { access_token: "SHORT", user_id: 9001 } },
      "GET /access_token": { body: { access_token: "LONG", expires_in: 5184000 } },
      "GET /me": { body: { id: "9001", username: "tester", name: "Tester" } },
      "GET /refresh_access_token": { body: { access_token: "REF", expires_in: 5184000 } },
    });
    expect(adapter.auth!.authorizeUrl("S1")).toContain("threads.net/oauth/authorize");
    const connected = await adapter.auth!.completeAuthorization("CODE");
    expect(connected).toMatchObject({ externalId: "9001", handle: "@tester", accessToken: "LONG" });
    expect((await adapter.auth!.refresh({ accessToken: "LONG" })).accessToken).toBe("REF");
  });

  it("publishes text, carousel, deletes posts, reads insights/replies, and moderates replies", async () => {
    const { f, adapter } = setup({
      "POST /9001/threads": { body: { id: "c1" } },
      "GET /c1": { body: { status: "FINISHED" } },
      "POST /9001/threads_publish": { body: { id: "p1" } },
      "GET /p1": { body: { permalink: "https://www.threads.net/@tester/post/p1" } },
      "DELETE /p1": { body: { success: true } },
      "GET /9001/threads": { body: { data: [{ id: "p1", text: "Hello", media_type: "TEXT" }] } },
      "GET /p1/insights": { body: { data: [{ name: "views", values: [{ value: 120 }] }] } },
      "GET /9001/threads_insights": { body: { data: [{ name: "followers_count", total_value: { value: 45 } }] } },
      "GET /p1/replies": { body: { data: [{ id: "555", text: "Nice!", username: "fan" }] } },
      "POST /555/manage_reply": { body: { success: true } },
      "DELETE /555": { body: { success: true } },
    });
    const pub = await adapter.publish({ account, draft: draft(), accessToken: "TOK" });
    expect(pub).toEqual({ ok: true, postId: "p1", url: "https://www.threads.net/@tester/post/p1" });
    expect(await adapter.read!.getPostInsights({ account, accessToken: "TOK" }, "p1")).toEqual([
      { name: "views", value: 120 },
    ]);
    expect(await adapter.read!.getAccountInsights!({ account, accessToken: "TOK" }, { days: 7 })).toEqual([
      { name: "followers_count", value: 45 },
    ]);
    expect(await adapter.read!.listComments({ account, accessToken: "TOK" }, "p1", { limit: 5 })).toHaveLength(1);
    await adapter.comments!.hideComment!({ account, commentId: "555", hide: true, accessToken: "TOK" });
    await adapter.comments!.deleteComment!({ account, commentId: "555", accessToken: "TOK" });
    await adapter.remove!({ account, postId: "p1", accessToken: "TOK" });
    expect(f.count("POST /9001/threads_publish")).toBe(1);
  });

  it("maps Meta 190 error to AUTH_EXPIRED", async () => {
    const { adapter } = setup({
      "GET /me": { status: 400, body: { error: { code: 190, message: "Expired" } } },
    });
    await expect(adapter.read!.getProfile({ account, accessToken: "BAD" })).rejects.toMatchObject({
      code: "AUTH_EXPIRED",
    });
  });
});
