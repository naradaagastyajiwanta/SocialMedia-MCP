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
        platform: z.enum(["instagram", "youtube", "linkedin", "tiktok", "facebook"]).describe("Platform to connect"),
      }),
    },
    guard(ctx.logger, ({ platform }) => ok(ctx.oauthService.begin(platform))),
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
}
