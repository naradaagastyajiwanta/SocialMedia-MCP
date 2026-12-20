import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { AppContext } from "../context.js";
import { registerPrompts } from "./prompts.js";
import { registerResources } from "./resources.js";
import { registerAccountTools } from "./tools/accounts.js";
import { registerCommentTools } from "./tools/comments.js";
import { registerDraftTools } from "./tools/drafts.js";
import { registerMediaTools } from "./tools/media.js";
import { registerInsightTools } from "./tools/insights.js";
import { registerPublishTools } from "./tools/publish.js";
import { registerScheduleTools } from "./tools/schedule.js";

export function buildServer(ctx: AppContext): McpServer {
  const server = new McpServer({ name: "social-mcp", version: "0.1.0" });
  registerAccountTools(server, ctx);
  registerCommentTools(server, ctx);
  registerDraftTools(server, ctx);
  registerInsightTools(server, ctx);
  registerPublishTools(server, ctx);
  registerScheduleTools(server, ctx);
  registerMediaTools(server, ctx);
  registerResources(server, ctx);
  registerPrompts(server);
  return server;
}
