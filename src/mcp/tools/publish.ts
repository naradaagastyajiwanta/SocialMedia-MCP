import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import * as z from "zod";
import type { AppContext } from "../../context.js";
import { guard, ok } from "../result.js";

export function registerPublishTools(server: McpServer, ctx: AppContext): void {
  server.registerTool(
    "publish_draft",
    {
      description:
        "Publish a draft NOW to all its accounts. This is public and cannot be cleanly undone. " +
        "Call first with confirm=false to get a preview, show it to the user, and call with confirm=true only after they approve.",
      inputSchema: z.object({ draft_id: z.string(), confirm: z.boolean().default(false) }),
      annotations: { destructiveHint: true },
    },
    guard(ctx.logger, async ({ draft_id, confirm }) =>
      ok(confirm ? await ctx.publishService.publish(draft_id) : ctx.publishService.preview(draft_id)),
    ),
  );

  server.registerTool(
    "delete_post",
    {
      description:
        "Delete a post that was published through this server (Facebook, LinkedIn, YouTube). This is public and CANNOT be undone. " +
        "Call first with confirm=false to get a preview, show it to the user, and call with confirm=true only after they approve.",
      inputSchema: z.object({
        draft_id: z.string().describe("The draft whose published post should be deleted"),
        account_id: z.string().optional().describe("Needed only when the draft was published to several accounts"),
        confirm: z.boolean().default(false),
      }),
      annotations: { destructiveHint: true },
    },
    guard(ctx.logger, async ({ draft_id, account_id, confirm }) =>
      ok(
        confirm
          ? await ctx.deleteService.remove(draft_id, account_id)
          : ctx.deleteService.preview(draft_id, account_id),
      ),
    ),
  );
}
