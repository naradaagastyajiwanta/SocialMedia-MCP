import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import * as z from "zod";
import { audit, createDraft, getAccount, getDraft, listAccounts, listDrafts, updateDraft } from "./db.js";
import { adapters } from "./platforms/registry.js";

const text = (v: unknown) => ({ content: [{ type: "text" as const, text: typeof v === "string" ? v : JSON.stringify(v, null, 2) }] });
const fail = (m: string) => ({ isError: true, content: [{ type: "text" as const, text: m }] });

export function buildServer(): McpServer {
  const server = new McpServer({ name: "social-mcp", version: "0.1.0" });

  server.registerTool("list_accounts", {
    description: "List connected social media accounts (id, platform, handle, token expiry). Tokens are never returned.",
    inputSchema: z.object({}),
    annotations: { readOnlyHint: true },
  }, async () => text(listAccounts()));

  server.registerTool("create_draft", {
    description: "Create a post draft for one or more connected accounts. Nothing is published. Use publish_draft afterwards.",
    inputSchema: z.object({
      account_ids: z.array(z.string()).min(1).describe("Account ids from list_accounts"),
      caption: z.string().max(5000),
      media: z.array(z.object({ url: z.url(), type: z.enum(["image", "video"]) })).default([]),
      options: z.record(z.string(), z.unknown()).default({}).describe("Platform extras, e.g. YouTube title/privacy"),
    }),
  }, async (a) => {
    const problems: string[] = [];
    for (const id of a.account_ids) {
      const acc = getAccount(id);
      if (!acc) { problems.push(`Unknown account ${id}`); continue; }
      const adapter = adapters[acc.platform];
      if (!adapter) { problems.push(`No adapter for ${acc.platform}`); continue; }
      const draft = { ...a, id: "", scheduled_at: null, status: "draft", results: {}, created_at: 0, updated_at: 0 };
      problems.push(...adapter.validate(draft).map((p) => `${acc.platform}/${acc.handle}: ${p}`));
    }
    if (problems.length) return fail(`Draft not created:\n- ${problems.join("\n- ")}`);
    const d = createDraft(a);
    audit("create_draft", { id: d.id, accounts: a.account_ids });
    return text(d);
  });

  server.registerTool("list_drafts", {
    description: "List drafts, newest first. Optionally filter by status.",
    inputSchema: z.object({ status: z.enum(["draft", "scheduled", "publishing", "published", "failed", "cancelled"]).optional() }),
    annotations: { readOnlyHint: true },
  }, async ({ status }) => text(listDrafts(status)));

  server.registerTool("publish_draft", {
    description: "Publish a draft NOW to all its accounts. This is public and cannot be cleanly undone. " +
      "Call first with confirm=false to get a preview, show it to the user, and call with confirm=true only after they approve.",
    inputSchema: z.object({ draft_id: z.string(), confirm: z.boolean().default(false) }),
    annotations: { destructiveHint: true },
  }, async ({ draft_id, confirm }) => {
    const d = getDraft(draft_id);
    if (!d) return fail(`Draft ${draft_id} not found`);
    if (d.status === "published") return fail("Draft is already published.");
    const targets = d.account_ids.map((id) => getAccount(id));
    if (targets.some((t) => !t)) return fail("One or more accounts of this draft no longer exist.");
    if (!confirm) {
      return text({
        preview: true, note: "Nothing was published. Re-run with confirm=true after the user approves.",
        will_post_to: targets.map((t) => `${t!.platform}/${t!.handle}`), caption: d.caption, media: d.media, options: d.options,
      });
    }
    updateDraft(d.id, { status: "publishing" });
    const results: Record<string, unknown> = {};
    for (const acc of targets as NonNullable<(typeof targets)[number]>[]) {
      try { results[acc.id] = await adapters[acc.platform].publish(acc, d); }
      catch (e) { results[acc.id] = { ok: false, error: (e as Error).message }; }
    }
    const allOk = Object.values(results).every((r: any) => r.ok);
    audit("publish_draft", { id: d.id, results });
    return text(updateDraft(d.id, { status: allOk ? "published" : "failed", results }));
  });

  return server;
}
