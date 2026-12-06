import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import * as z from "zod";
import type { AppContext } from "../../context.js";
import { guard, ok } from "../result.js";

export function registerMediaTools(server: McpServer, ctx: AppContext): void {
  server.registerTool(
    "request_upload",
    {
      description:
        "Get a one-time upload link for a video or image that is not online yet. Give the user the `curl` command; they run it " +
        "where the file is. Afterwards use `publicUrl` as media.url in create_draft. The file is kept for a limited time and then deleted.",
      inputSchema: z.object({
        filename: z.string().min(1).max(200).describe("Name with extension: .mp4, .mov, .jpg, .jpeg or .png"),
      }),
    },
    guard(ctx.logger, ({ filename }) => ok(ctx.mediaService.requestUpload(filename))),
  );
}
