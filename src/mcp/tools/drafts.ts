import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import * as z from "zod";
import type { AppContext } from "../../context.js";
import { DRAFT_STATUSES } from "../../domain/types.js";
import { guard, ok } from "../result.js";

export function registerDraftTools(server: McpServer, ctx: AppContext): void {
  server.registerTool(
    "create_draft",
    {
      description:
        "Create a post draft for one or more connected accounts. Nothing is published. Use publish_draft afterwards.",
      inputSchema: z.object({
        account_ids: z.array(z.string()).min(1).describe("Account ids from list_accounts"),
        caption: z.string().max(65000),
        media: z.array(z.object({ url: z.url(), type: z.enum(["image", "video"]) })).default([]),
        options: z.record(z.string(), z.unknown()).default({}).describe("Platform extras, e.g. YouTube title/privacy"),
      }),
    },
    guard(ctx.logger, (a) =>
      ok(
        ctx.draftService.create({ accountIds: a.account_ids, caption: a.caption, media: a.media, options: a.options }),
      ),
    ),
  );

  server.registerTool(
    "list_drafts",
    {
      description: "List drafts, newest first. Optionally filter by status.",
      inputSchema: z.object({ status: z.enum(DRAFT_STATUSES).optional() }),
      annotations: { readOnlyHint: true },
    },
    guard(ctx.logger, ({ status }) => ok(ctx.drafts.list(status))),
  );
}
