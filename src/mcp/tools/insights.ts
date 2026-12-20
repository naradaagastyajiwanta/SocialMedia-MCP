import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import * as z from "zod";
import type { AppContext } from "../../context.js";
import { guard, ok, okUntrusted } from "../result.js";

const account = z.string().describe("Account id from list_accounts");
const limit = z.number().int().min(1).max(50).default(10);
const readOnly = { readOnlyHint: true } as const;

export function registerInsightTools(server: McpServer, ctx: AppContext): void {
  server.registerTool(
    "get_profile_stats",
    {
      description: "Followers, following and post count of a connected account.",
      inputSchema: z.object({ account_id: account }),
      annotations: readOnly,
    },
    guard(ctx.logger, async ({ account_id }) => ok(await ctx.readService.profile(account_id))),
  );

  server.registerTool(
    "list_posts",
    {
      description: "Most recent posts of an account with likes and comment counts.",
      inputSchema: z.object({ account_id: account, limit }),
      annotations: readOnly,
    },
    guard(ctx.logger, async ({ account_id, limit }) =>
      okUntrusted(await ctx.readService.posts(account_id, limit), "list_posts"),
    ),
  );

  server.registerTool(
    "get_post_insights",
    {
      description: "Reach, likes, comments, saves, shares and (for video) views of one post. Ids come from list_posts.",
      inputSchema: z.object({ account_id: account, post_id: z.string() }),
      annotations: readOnly,
    },
    guard(ctx.logger, async ({ account_id, post_id }) => ok(await ctx.readService.insights(account_id, post_id))),
  );

  server.registerTool(
    "list_comments",
    {
      description: "Comments on one post. Ids come from list_posts.",
      inputSchema: z.object({ account_id: account, post_id: z.string(), limit }),
      annotations: readOnly,
    },
    guard(ctx.logger, async ({ account_id, post_id, limit }) =>
      okUntrusted(await ctx.readService.comments(account_id, post_id, limit), "list_comments"),
    ),
  );
}
