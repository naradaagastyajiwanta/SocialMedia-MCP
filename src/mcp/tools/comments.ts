import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import * as z from "zod";
import type { AppContext } from "../../context.js";
import { guard, ok, okUntrusted } from "../result.js";

const account = z.string().describe("Account id from list_accounts");
const commentText = z.string().min(1).max(10000).describe("Comment text to post");

export function registerCommentTools(server: McpServer, ctx: AppContext): void {
  server.registerTool(
    "create_comment",
    {
      description:
        "Post a top-level comment on a post or video (Instagram, Facebook Pages, YouTube). This is public and cannot be cleanly undone. " +
        "Call first with confirm=false to get a preview and `confirmationToken`, show it to the user, and call with confirm=true and `confirmation_token` only after they approve.",
      inputSchema: z.object({
        account_id: account,
        post_id: z.string().min(1).describe("Post or video id from list_posts"),
        text: commentText,
        confirm: z.boolean().default(false),
        confirmation_token: z.string().optional().describe("Required when confirm=true; returned by the preview call"),
      }),
      annotations: { destructiveHint: true },
    },
    guard(ctx.logger, async ({ account_id, post_id, text, confirm, confirmation_token }) =>
      ok(
        confirm
          ? await ctx.commentService.create({
              accountId: account_id,
              postId: post_id,
              text,
              confirmationToken: confirmation_token ?? "",
            })
          : ctx.commentService.previewCreate({ accountId: account_id, postId: post_id, text }),
      ),
    ),
  );

  server.registerTool(
    "reply_comment",
    {
      description:
        "Reply to an existing comment (Instagram, Facebook Pages, YouTube). This is public and cannot be cleanly undone. " +
        "Call first with confirm=false to get a preview and `confirmationToken`, show it to the user, and call with confirm=true and `confirmation_token` only after they approve.",
      inputSchema: z.object({
        account_id: account,
        comment_id: z.string().min(1).describe("Comment id from list_comments"),
        text: commentText,
        confirm: z.boolean().default(false),
        confirmation_token: z.string().optional().describe("Required when confirm=true; returned by the preview call"),
      }),
      annotations: { destructiveHint: true },
    },
    guard(ctx.logger, async ({ account_id, comment_id, text, confirm, confirmation_token }) =>
      ok(
        confirm
          ? await ctx.commentService.reply({
              accountId: account_id,
              commentId: comment_id,
              text,
              confirmationToken: confirmation_token ?? "",
            })
          : ctx.commentService.previewReply({ accountId: account_id, commentId: comment_id, text }),
      ),
    ),
  );

  server.registerTool(
    "moderate_comment",
    {
      description:
        "Hide, unhide, or delete an existing comment (Instagram, Facebook Pages hide/unhide/delete; YouTube delete). " +
        "Call first with confirm=false to get a preview and `confirmationToken`, then call with confirm=true and `confirmation_token` after approval.",
      inputSchema: z.object({
        account_id: account,
        comment_id: z.string().min(1),
        action: z.enum(["hide", "unhide", "delete"]),
        confirm: z.boolean().default(false),
        confirmation_token: z.string().optional(),
      }),
      annotations: { destructiveHint: true },
    },
    guard(ctx.logger, async ({ account_id, comment_id, action, confirm, confirmation_token }) =>
      ok(
        confirm
          ? await ctx.commentService.moderate({
              accountId: account_id,
              commentId: comment_id,
              action,
              confirmationToken: confirmation_token ?? "",
            })
          : ctx.commentService.previewModerate({ accountId: account_id, commentId: comment_id, action }),
      ),
    ),
  );

  server.registerTool(
    "list_unanswered_comments",
    {
      description:
        "Scan recent posts across connected accounts that support comment reading (IG, FB, YT, Threads, Bluesky) and return comments without an owner reply.",
      inputSchema: z.object({
        account_ids: z.array(z.string()).optional(),
        posts_per_account: z.number().int().min(1).max(20).default(5),
        comments_per_post: z.number().int().min(1).max(50).default(20),
      }),
      annotations: { readOnlyHint: true },
    },
    guard(ctx.logger, async ({ account_ids, posts_per_account, comments_per_post }) =>
      okUntrusted(
        await ctx.analyticsService.unansweredComments({
          ...(account_ids && { accountIds: account_ids }),
          postsPerAccount: posts_per_account,
          commentsPerPost: comments_per_post,
        }),
        "list_unanswered_comments",
      ),
    ),
  );
}
