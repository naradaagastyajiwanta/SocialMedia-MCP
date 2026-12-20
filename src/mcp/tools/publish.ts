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
        "Call first with confirm=false to get a preview and a single-use `confirmationToken`, show the preview to the user, " +
        "then call with confirm=true and `confirmation_token` only after they approve. " +
        "Set async=true for videos or multi-platform publishes to avoid HTTP proxy timeouts (then poll get_publish_status).",
      inputSchema: z.object({
        draft_id: z.string(),
        confirm: z.boolean().default(false),
        confirmation_token: z.string().optional().describe("Required when confirm=true; returned by the preview call"),
        async: z.boolean().default(false).describe("Start publishing in the background and return immediately"),
      }),
      annotations: { destructiveHint: true },
    },
    guard(ctx.logger, async ({ draft_id, confirm, confirmation_token, async: runAsync }) => {
      if (!confirm) return ok(ctx.publishService.preview(draft_id));
      if (runAsync) return ok(ctx.publishService.publishAsync(draft_id, confirmation_token ?? ""));
      return ok(await ctx.publishService.publish(draft_id, confirmation_token ?? ""));
    }),
  );

  server.registerTool(
    "get_publish_status",
    {
      description: "Check progress and per-account results of a draft (especially after async publish_draft).",
      inputSchema: z.object({ draft_id: z.string() }),
      annotations: { readOnlyHint: true },
    },
    guard(ctx.logger, ({ draft_id }) => ok(ctx.publishService.status(draft_id))),
  );

  server.registerTool(
    "delete_post",
    {
      description:
        "Delete a post that was published through this server (Facebook, LinkedIn, YouTube). This is public and CANNOT be undone. " +
        "Call first with confirm=false to get a preview and `confirmationToken`, show it to the user, and call with confirm=true and `confirmation_token` only after they approve.",
      inputSchema: z.object({
        draft_id: z.string().describe("The draft whose published post should be deleted"),
        account_id: z.string().optional().describe("Needed only when the draft was published to several accounts"),
        confirm: z.boolean().default(false),
        confirmation_token: z.string().optional().describe("Required when confirm=true; returned by the preview call"),
      }),
      annotations: { destructiveHint: true },
    },
    guard(ctx.logger, async ({ draft_id, account_id, confirm, confirmation_token }) =>
      ok(
        confirm
          ? await ctx.deleteService.remove(draft_id, account_id, confirmation_token ?? "")
          : ctx.deleteService.preview(draft_id, account_id),
      ),
    ),
  );
}
