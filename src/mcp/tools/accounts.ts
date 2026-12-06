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
      inputSchema: z.object({ platform: z.enum(["instagram", "youtube", "linkedin"]).describe("Platform to connect") }),
    },
    guard(ctx.logger, ({ platform }) => ok(ctx.oauthService.begin(platform))),
  );
}
