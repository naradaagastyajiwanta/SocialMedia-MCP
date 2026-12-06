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
    return { isError: Boolean(r.isError), text, json: () => JSON.parse(text) as Record<string, unknown> };
  };
  return { call, accountId, adapter, client };
}

describe("MCP tools", () => {
  it("exposes exactly the documented tools", async () => {
    const { client } = await connect();
    const names = (await client.listTools()).tools.map((t) => t.name).sort();
    expect(names).toEqual(["create_draft", "list_accounts", "list_drafts", "publish_draft"]);
  });

  it("never returns a token", async () => {
    const { call } = await connect();
    expect((await call("list_accounts")).text).not.toContain("secret-token-123");
  });

  it("enforces the two-step publish flow end to end", async () => {
    const { call, accountId, adapter } = await connect();
    const draft = (await call("create_draft", { account_ids: [accountId], caption: "hi" })).json();
    const id = String(draft["id"]);

    const preview = await call("publish_draft", { draft_id: id });
    expect(preview.json()["preview"]).toBe(true);
    expect(adapter.calls).toBe(0);

    const published = await call("publish_draft", { draft_id: id, confirm: true });
    expect(published.json()["status"]).toBe("published");
    expect(adapter.calls).toBe(1);

    const again = await call("publish_draft", { draft_id: id, confirm: true });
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
});
