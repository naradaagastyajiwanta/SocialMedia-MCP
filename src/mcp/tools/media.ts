import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import * as z from "zod";
import type { AppContext } from "../../context.js";
import { guard, ok } from "../result.js";

export function registerMediaTools(server: McpServer, ctx: AppContext): void {
  server.registerTool(
    "request_upload",
    {
      description:
        "Put a video or image online temporarily so it can be used in create_draft. Returns a one-time upload link (valid 15 minutes), " +
        "a browser-friendly `webUploadUrl` (open directly for drag-and-drop upload), and the `publicUrl` to use as media.url afterwards. " +
        "If you can run code or commands and have the file (for example the user attached it) with network access, upload it YOURSELF: " +
        "run the returned `curl` command with the real file path, check for HTTP 201, then continue. " +
        "Only if you cannot (no file access, or the network blocks the domain), give the user `webUploadUrl` (for browser) or the `curl` command. " +
        "Never ask the user to paste file contents into the chat. The file is deleted automatically after a while.",
      inputSchema: z.object({
        filename: z
          .string()
          .min(1)
          .max(200)
          .describe("Name with extension: .mp4, .mov, .jpg, .jpeg, .png, .webp, or .pdf"),
      }),
    },
    guard(ctx.logger, ({ filename }) => ok(ctx.mediaService.requestUpload(filename))),
  );
}
