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
}
