import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import * as z from "zod";
import type { AppContext } from "../../context.js";
import { guard, ok } from "../result.js";

const account = z.string().describe("Account id from list_accounts");
const commentText = z.string().min(1).max(10000).describe("Comment text to post");

export function registerCommentTools(server: McpServer, ctx: AppContext): void {
  server.registerTool(
    "create_comment",
    {
      description:
        "Post a top-level comment on a post or video (Instagram, Facebook Pages, YouTube). This is public and cannot be cleanly undone. " +
        "Call first with confirm=false to get a preview, show it to the user, and call with confirm=true only after they approve.",
      inputSchema: z.object({
        account_id: account,
        post_id: z.string().min(1).describe("Post or video id from list_posts"),
        text: commentText,
        confirm: z.boolean().default(false),
      }),
      annotations: { destructiveHint: true },
    },
    guard(ctx.logger, async ({ account_id, post_id, text, confirm }) =>
      ok(
        confirm
          ? await ctx.commentService.create({ accountId: account_id, postId: post_id, text })
          : ctx.commentService.previewCreate({ accountId: account_id, postId: post_id, text }),
      ),
    ),
  );

  server.registerTool(
    "reply_comment",
    {
      description:
        "Reply to an existing comment (Instagram, Facebook Pages, YouTube). This is public and cannot be cleanly undone. " +
        "Call first with confirm=false to get a preview, show it to the user, and call with confirm=true only after they approve.",
      inputSchema: z.object({
        account_id: account,
        comment_id: z.string().min(1).describe("Comment id from list_comments"),
        text: commentText,
        confirm: z.boolean().default(false),
      }),
      annotations: { destructiveHint: true },
    },
    guard(ctx.logger, async ({ account_id, comment_id, text, confirm }) =>
      ok(
        confirm
          ? await ctx.commentService.reply({ accountId: account_id, commentId: comment_id, text })
          : ctx.commentService.previewReply({ accountId: account_id, commentId: comment_id, text }),
      ),
    ),
  );
}
