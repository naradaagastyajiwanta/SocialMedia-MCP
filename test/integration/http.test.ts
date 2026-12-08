import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../src/http/app.js";
import { testContext } from "../helpers/context.js";

const TOKEN = "t".repeat(40);
let base = "";
let close: () => void = () => undefined;

beforeAll(async () => {
  const server = createApp(testContext(), TOKEN).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  close = () => server.close();
});
afterAll(() => close());

const rpc = (token: string, method = "POST") =>
  fetch(`${base}/mcp/${token}`, {
    method,
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: method === "POST" ? JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) : undefined,
  });

describe("HTTP app", () => {
  it("answers the health check", async () => {
    expect(await (await fetch(`${base}/healthz`)).text()).toBe("ok");
  });

  it("returns 404 for a wrong token and does not reveal the endpoint", async () => {
    expect((await rpc("wrong")).status).toBe(404);
    expect((await rpc("t".repeat(39))).status).toBe(404);
  });

  it("returns 405 for non-POST on the right token", async () => {
    expect((await rpc(TOKEN, "GET")).status).toBe(405);
  });

  it("serves MCP on the right token", async () => {
    const res = await rpc(TOKEN);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("list_accounts");
  });

  it("serves public landing, terms and privacy pages with strict CSP", async () => {
    for (const [path, heading] of [
      ["/", "Clipper Jiwan"],
      ["/terms", "Terms of Service"],
      ["/privacy", "Privacy Policy"],
    ] as const) {
      const res = await fetch(`${base}${path}`);
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toContain("text/html");
      expect(res.headers.get("content-security-policy")).toContain("default-src 'none'");
      expect(await res.text()).toContain(heading);
    }
    expect((await fetch(`${base}/unknown`)).status).toBe(404);
  });
});
