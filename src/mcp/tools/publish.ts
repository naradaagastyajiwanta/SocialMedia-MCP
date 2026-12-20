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
    "update_post",
    {
      description:
        "Update metadata, privacy, tags, or thumbnail of an existing published post (YouTube). " +
        "Provide either `draft_id` or both `account_id` and `post_id`. Call first with confirm=false to get a preview and `confirmationToken`.",
      inputSchema: z.object({
        draft_id: z.string().optional(),
        account_id: z.string().optional(),
        post_id: z.string().optional(),
        title: z.string().max(100).optional(),
        description: z.string().max(5000).optional(),
        tags: z.array(z.string()).optional(),
        privacy: z.enum(["private", "unlisted", "public"]).optional(),
        category_id: z.string().optional(),
        thumbnail_url: z.url().optional(),
        confirm: z.boolean().default(false),
        confirmation_token: z.string().optional(),
      }),
      annotations: { destructiveHint: true },
    },
    guard(ctx.logger, async (a) => {
      const input = {
        ...(a.draft_id && { draftId: a.draft_id }),
        ...(a.account_id && { accountId: a.account_id }),
        ...(a.post_id && { postId: a.post_id }),
        ...(a.title !== undefined && { title: a.title }),
        ...(a.description !== undefined && { description: a.description }),
        ...(a.tags !== undefined && { tags: a.tags }),
        ...(a.privacy !== undefined && { privacy: a.privacy }),
        ...(a.category_id !== undefined && { categoryId: a.category_id }),
        ...(a.thumbnail_url !== undefined && { thumbnailUrl: a.thumbnail_url }),
        ...(a.confirmation_token && { confirmationToken: a.confirmation_token }),
      };
      return ok(a.confirm ? await ctx.updatePostService.update(input) : ctx.updatePostService.preview(input));
    }),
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
