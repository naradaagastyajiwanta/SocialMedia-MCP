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
      description:
        "Most recent posts of an account with likes and comment counts. Pass `cursor` to paginate (returns `{ items, nextCursor }`).",
      inputSchema: z.object({ account_id: account, limit, cursor: z.string().optional() }),
      annotations: readOnly,
    },
    guard(ctx.logger, async ({ account_id, limit, cursor }) =>
      okUntrusted(
        cursor !== undefined
          ? await ctx.readService.postsPage(account_id, { limit, cursor })
          : await ctx.readService.posts(account_id, limit),
        "list_posts",
      ),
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
    "get_video_retention",
    {
      description:
        "Video watch-time and retention curve across the video timeline (YouTube 100-point curve with seconds & relative performance; Facebook 40-interval retention graph; Instagram Reels avg watch time & 3s skip rate).",
      inputSchema: z.object({ account_id: account, post_id: z.string().min(1) }),
      annotations: readOnly,
    },
    guard(ctx.logger, async ({ account_id, post_id }) => ok(await ctx.readService.videoRetention(account_id, post_id))),
  );

  server.registerTool(
    "get_account_insights",
    {
      description:
        "Account-level analytics over the last N days (e.g. YouTube watch time/retention, Instagram reach/followers, Facebook Page views).",
      inputSchema: z.object({ account_id: account, days: z.number().int().min(1).max(90).default(7) }),
      annotations: readOnly,
    },
    guard(ctx.logger, async ({ account_id, days }) => ok(await ctx.readService.accountInsights(account_id, days))),
  );

  server.registerTool(
    "list_comments",
    {
      description:
        "Comments on one post. Ids come from list_posts. Pass `cursor` to paginate (returns `{ items, nextCursor }`).",
      inputSchema: z.object({ account_id: account, post_id: z.string(), limit, cursor: z.string().optional() }),
      annotations: readOnly,
    },
    guard(ctx.logger, async ({ account_id, post_id, limit, cursor }) =>
      okUntrusted(
        cursor !== undefined
          ? await ctx.readService.commentsPage(account_id, post_id, { limit, cursor })
          : await ctx.readService.comments(account_id, post_id, limit),
        "list_comments",
      ),
    ),
  );

  server.registerTool(
    "capture_post_snapshot",
    {
      description: "Capture and persist a metric snapshot for one post or every published post of a draft.",
      inputSchema: z.object({
        draft_id: z.string().optional(),
        account_id: z.string().optional(),
        post_id: z.string().optional(),
      }),
    },
    guard(ctx.logger, async ({ draft_id, account_id, post_id }) =>
      ok(
        await ctx.analyticsService.captureSnapshot({
          ...(draft_id && { draftId: draft_id }),
          ...(account_id && { accountId: account_id }),
          ...(post_id && { postId: post_id }),
        }),
      ),
    ),
  );

  server.registerTool(
    "get_cross_platform_summary",
    {
      description:
        "Compare performance across platforms for a published draft (with engagement rate & snapshot deltas) or summarize recent posts across accounts.",
      inputSchema: z.object({
        draft_id: z.string().optional(),
        account_ids: z.array(z.string()).optional(),
        limit: z.number().int().min(1).max(50).default(10),
      }),
      annotations: readOnly,
    },
    guard(ctx.logger, async ({ draft_id, account_ids, limit }) =>
      ok(
        await ctx.analyticsService.crossPlatformSummary({
          ...(draft_id && { draftId: draft_id }),
          ...(account_ids && { accountIds: account_ids }),
          limit,
        }),
      ),
    ),
  );

  server.registerTool(
    "get_best_times",
    {
      description: "Rank top posting day/hour windows for an account based on historical engagement.",
      inputSchema: z.object({
        account_id: account,
        timezone: z.string().optional().describe("IANA timezone (defaults to account preset or UTC)"),
        sample_posts: z.number().int().min(1).max(50).default(50),
      }),
      annotations: readOnly,
    },
    guard(ctx.logger, async ({ account_id, timezone, sample_posts }) =>
      ok(
        await ctx.analyticsService.bestTimes({
          accountId: account_id,
          ...(timezone && { timezone }),
          samplePosts: sample_posts,
        }),
      ),
    ),
  );
}
