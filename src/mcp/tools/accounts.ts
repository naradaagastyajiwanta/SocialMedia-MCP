import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import * as z from "zod";
import type { AppContext } from "../../context.js";
import { guard, ok } from "../result.js";

export function registerAccountTools(server: McpServer, ctx: AppContext): void {
  server.registerTool(
    "list_accounts",
    {
      description:
        "List connected social media accounts (id, platform, handle, token expiry). Tokens are never returned.",
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true },
    },
    guard(ctx.logger, () => ok(ctx.accounts.list())),
  );

  server.registerTool(
    "connect_account",
    {
      description:
        "Start connecting a social account. Returns a URL the account owner must open in a browser and approve. " +
        "The account appears in list_accounts once they finish. The link is single-use and expires in 10 minutes.",
      inputSchema: z.object({
        platform: z
          .enum(["instagram", "youtube", "linkedin", "tiktok", "facebook", "threads"])
          .describe("Platform to connect"),
      }),
    },
    guard(ctx.logger, ({ platform }) => ok(ctx.oauthService.begin(platform))),
  );

  server.registerTool(
    "connect_bluesky",
    {
      description:
        "Connect a Bluesky account using an App Password (never stored or logged — only encrypted session JWTs are kept).",
      inputSchema: z.object({
        identifier: z.string().min(1).describe("Bluesky handle (e.g. name.bsky.social) or email"),
        app_password: z.string().min(1).describe("Bluesky App Password"),
        service_url: z.url().optional().describe("Optional custom PDS URL (default https://bsky.social)"),
      }),
    },
    guard(ctx.logger, async ({ identifier, app_password, service_url }) =>
      ok(
        await ctx.accountService.connectBluesky({
          identifier,
          appPassword: app_password,
          ...(service_url && { serviceUrl: service_url }),
        }),
      ),
    ),
  );

  server.registerTool(
    "disconnect_account",
    {
      description:
        "Remove a connected account and its stored tokens from this server. Posts already published stay on the platform, " +
        "but delete_post will no longer work for them, and unfinished drafts for this account can no longer be published. " +
        "Call first with confirm=false to get a preview and `confirmationToken`, show it to the user, and call with confirm=true and `confirmation_token` only after they approve.",
      inputSchema: z.object({
        account_id: z.string().describe("From list_accounts"),
        confirm: z.boolean().default(false),
        confirmation_token: z.string().optional().describe("Required when confirm=true; returned by the preview call"),
      }),
      annotations: { destructiveHint: true },
    },
    guard(ctx.logger, ({ account_id, confirm, confirmation_token }) =>
      ok(
        confirm
          ? ctx.accountService.remove(account_id, confirmation_token ?? "")
          : ctx.accountService.preview(account_id),
      ),
    ),
  );

  server.registerTool(
    "get_token_health",
    {
      description:
        "Inspect token expiry, refresh capability, and optional publishing quota usage across all connected accounts. Tokens are never returned.",
      inputSchema: z.object({
        check_quotas: z
          .boolean()
          .default(false)
          .describe("When true, queries live daily quota where supported (e.g. IG)"),
      }),
      annotations: { readOnlyHint: true },
    },
    guard(ctx.logger, async ({ check_quotas }) =>
      ok(await ctx.healthService.tokenHealth({ checkQuotas: check_quotas })),
    ),
  );

  server.registerTool(
    "set_account_preset",
    {
      description:
        "Store default metadata for an account (brand group, timezone, default_options merged beneath draft options, optional default_caption_suffix).",
      inputSchema: z.object({
        account_id: z.string(),
        brand: z.string().max(80).optional(),
        timezone: z.string().max(80).optional(),
        default_options: z.record(z.string(), z.unknown()).optional(),
        default_caption_suffix: z.string().max(500).optional(),
      }),
    },
    guard(ctx.logger, (a) =>
      ok(
        ctx.accountService.setPreset(a.account_id, {
          ...(a.brand !== undefined && { brand: a.brand }),
          ...(a.timezone !== undefined && { timezone: a.timezone }),
          ...(a.default_options !== undefined && { defaultOptions: a.default_options }),
          ...(a.default_caption_suffix !== undefined && { defaultCaptionSuffix: a.default_caption_suffix }),
        }),
      ),
    ),
  );

  server.registerTool(
    "list_audit_log",
    {
      description: "List recent write/security audit log entries (secrets are always redacted).",
      inputSchema: z.object({
        limit: z.number().int().min(1).max(200).default(50),
        action: z.string().max(80).optional(),
      }),
      annotations: { readOnlyHint: true },
    },
    guard(ctx.logger, ({ limit, action }) => ok(ctx.audit.recent(limit, action))),
  );
}
