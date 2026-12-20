import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import * as z from "zod";
import type { AppContext } from "../../context.js";
import { DRAFT_STATUSES, type PlatformOverride } from "../../domain/types.js";
import { guard, ok } from "../result.js";

const mediaSchema = z.array(z.object({ url: z.url(), type: z.enum(["image", "video", "document"]) }));
const overrideSchema = z.record(
  z.string(),
  z.object({
    caption: z.string().max(65000).optional(),
    options: z.record(z.string(), z.unknown()).optional(),
  }),
);

const cleanOverrides = (
  raw?: Record<string, { caption?: string | undefined; options?: Record<string, unknown> | undefined }>,
): Record<string, PlatformOverride> => {
  if (!raw) return {};
  return Object.fromEntries(
    Object.entries(raw).map(([k, v]) => [
      k,
      {
        ...(v.caption !== undefined && { caption: v.caption }),
        ...(v.options !== undefined && { options: v.options }),
      },
    ]),
  );
};

export function registerDraftTools(server: McpServer, ctx: AppContext): void {
  server.registerTool(
    "create_draft",
    {
      description:
        "Create a post draft for one or more connected accounts. Supports per-platform/per-account `overrides` so conflicting options (e.g. YouTube vs TikTok privacy) never collide. Nothing is published. Use publish_draft afterwards.",
      inputSchema: z.object({
        account_ids: z.array(z.string()).min(1).describe("Account ids from list_accounts"),
        caption: z.string().max(65000),
        media: mediaSchema.default([]),
        options: z.record(z.string(), z.unknown()).default({}).describe("Shared platform extras"),
        overrides: overrideSchema
          .default({})
          .describe("Per-platform or per-account overrides keyed by platform name or account_id"),
      }),
    },
    guard(ctx.logger, (a) =>
      ok(
        ctx.draftService.create({
          accountIds: a.account_ids,
          caption: a.caption,
          media: a.media,
          options: a.options,
          overrides: cleanOverrides(a.overrides),
        }),
      ),
    ),
  );

  server.registerTool(
    "get_draft",
    {
      description: "Fetch a single draft by id.",
      inputSchema: z.object({ draft_id: z.string() }),
      annotations: { readOnlyHint: true },
    },
    guard(ctx.logger, ({ draft_id }) => ok(ctx.draftService.get(draft_id))),
  );

  server.registerTool(
    "update_draft",
    {
      description: "Edit an unpublished draft (caption, media, accounts, options, or overrides) and re-validate it.",
      inputSchema: z.object({
        draft_id: z.string(),
        account_ids: z.array(z.string()).min(1).optional(),
        caption: z.string().max(65000).optional(),
        media: mediaSchema.optional(),
        options: z.record(z.string(), z.unknown()).optional(),
        overrides: overrideSchema.optional(),
      }),
    },
    guard(ctx.logger, (a) =>
      ok(
        ctx.draftService.update(a.draft_id, {
          ...(a.account_ids !== undefined && { accountIds: a.account_ids }),
          ...(a.caption !== undefined && { caption: a.caption }),
          ...(a.media !== undefined && { media: a.media }),
          ...(a.options !== undefined && { options: a.options }),
          ...(a.overrides !== undefined && { overrides: cleanOverrides(a.overrides) }),
        }),
      ),
    ),
  );

  server.registerTool(
    "cancel_draft",
    {
      description: "Cancel a draft or scheduled post so it cannot be published.",
      inputSchema: z.object({ draft_id: z.string() }),
    },
    guard(ctx.logger, ({ draft_id }) => ok(ctx.draftService.cancel(draft_id))),
  );

  server.registerTool(
    "delete_draft",
    {
      description: "Permanently delete an unpublished draft record from this server.",
      inputSchema: z.object({ draft_id: z.string() }),
      annotations: { destructiveHint: true },
    },
    guard(ctx.logger, ({ draft_id }) => ok(ctx.draftService.remove(draft_id))),
  );

  server.registerTool(
    "duplicate_draft",
    {
      description: "Clone an existing draft into a new unpublished draft.",
      inputSchema: z.object({ draft_id: z.string() }),
    },
    guard(ctx.logger, ({ draft_id }) => ok(ctx.draftService.duplicate(draft_id))),
  );

  server.registerTool(
    "list_drafts",
    {
      description: "List drafts, newest first. Optionally filter by status or paginate with limit/cursor.",
      inputSchema: z.object({
        status: z.enum(DRAFT_STATUSES).optional(),
        limit: z.number().int().min(1).max(100).optional(),
        cursor: z.string().optional(),
      }),
      annotations: { readOnlyHint: true },
    },
    guard(ctx.logger, ({ status, limit, cursor }) =>
      ok(
        limit !== undefined || cursor !== undefined
          ? ctx.drafts.listPage({ ...(status && { status }), ...(limit && { limit }), ...(cursor && { cursor }) })
          : ctx.drafts.list(status),
      ),
    ),
  );
}
