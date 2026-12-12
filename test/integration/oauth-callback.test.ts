import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AppError } from "../../src/core/errors.js";
import { createApp } from "../../src/http/app.js";
import { fakeAdapter, testContext } from "../helpers/context.js";

let failWith: Error | undefined;
let multiAccounts = false;
const ctx = testContext([
  fakeAdapter("instagram", undefined, undefined, {
    auth: {
      authorizeUrl: (s) => `https://auth.example.com/?state=${s}`,
      completeAuthorization: () =>
        failWith
          ? Promise.reject(failWith)
          : Promise.resolve({ externalId: "7", handle: "@ok", accessToken: "t", expiresAt: null, meta: {} }),
      completeAuthorizationAll: () =>
        failWith
          ? Promise.reject(failWith)
          : multiAccounts
            ? Promise.resolve([
                { externalId: "p1", handle: "Page One", accessToken: "t1", expiresAt: null, meta: {} },
                { externalId: "p2", handle: "Page Two", accessToken: "t2", expiresAt: null, meta: {} },
              ])
            : Promise.resolve([{ externalId: "7", handle: "@ok", accessToken: "t", expiresAt: null, meta: {} }]),
      refresh: () => Promise.reject(new Error("unused")),
    },
  }),
]);
let base = "";
let close = () => {};

beforeAll(async () => {
  const server = createApp(ctx, "t".repeat(40)).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  close = () => server.close();
});
afterAll(() => close());

const newState = () => new URL(ctx.oauthService.begin("instagram").authorizeUrl).searchParams.get("state")!;
const callback = (q: string) => fetch(`${base}/oauth/instagram/callback?${q}`);

describe("OAuth callback", () => {
  it("connects the account and shows a success page", async () => {
    failWith = undefined;
    const res = await callback(`code=C&state=${newState()}`);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("@ok is now connected");
    expect(ctx.accounts.list().map((a) => a.handle)).toContain("@ok");
  });

  it("sends privacy headers because the URL carries a code", async () => {
    const res = await callback(`code=C&state=${newState()}`);
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("content-security-policy")).toContain("default-src 'none'");
  });

  it("rejects a forged state", async () => {
    const res = await callback("code=C&state=forged");
    expect(res.status).toBe(400);
    expect(await res.text()).toContain("invalid or expired");
  });

  it("rejects a reused state", async () => {
    const state = newState();
    expect((await callback(`code=C&state=${state}`)).status).toBe(200);
    expect((await callback(`code=C&state=${state}`)).status).toBe(400);
  });

  it("handles the user cancelling", async () => {
    const res = await callback("error=access_denied&error_reason=user_denied");
    expect(res.status).toBe(400);
    expect(await res.text()).toContain("cancelled");
  });

  it("rejects a callback without code or state", async () => {
    expect((await callback("code=C")).status).toBe(400);
    expect((await callback("")).status).toBe(400);
  });

  it("escapes platform messages, so nothing can inject HTML", async () => {
    failWith = new AppError("PLATFORM_REJECTED", '<script>alert("x")</script>');
    const body = await (await callback(`code=C&state=${newState()}`)).text();
    expect(body).not.toContain("<script>");
    expect(body).toContain("&lt;script&gt;");
  });

  it("hides unexpected internal errors", async () => {
    failWith = new Error("db password=hunter2");
    const body = await (await callback(`code=C&state=${newState()}`)).text();
    expect(body).not.toContain("hunter2");
    expect(body).toContain("Unexpected internal error");
  });

  it("lists all connected accounts when multiple accounts are returned", async () => {
    failWith = undefined;
    multiAccounts = true;
    const res = await callback(`code=C&state=${newState()}`);
    multiAccounts = false;
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain("Connected 2 instagram accounts (Page One, Page Two)");
    expect(ctx.accounts.list().map((a) => a.handle)).toEqual(expect.arrayContaining(["Page One", "Page Two"]));
  });
});
