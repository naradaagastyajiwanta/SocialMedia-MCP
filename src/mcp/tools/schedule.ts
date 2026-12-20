import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import * as z from "zod";
import type { AppContext } from "../../context.js";
import { guard, ok } from "../result.js";

export function registerScheduleTools(server: McpServer, ctx: AppContext): void {
  server.registerTool(
    "schedule_post",
    {
      description:
        "Schedule a draft for automatic future publishing. Automatically extends retention of any local uploaded media so it is not purged early. " +
        "Call first with confirm=false to get a preview and `confirmationToken`, show it to the user, and call with confirm=true and `confirmation_token` after approval.",
      inputSchema: z.object({
        draft_id: z.string(),
        scheduled_at: z
          .union([z.number().int(), z.string().min(1)])
          .describe("Future time as ISO-8601 string (e.g. 2026-12-25T10:00:00+07:00) or Unix seconds"),
        timezone: z.string().optional().describe("Optional IANA timezone for preview display (e.g. Asia/Jakarta)"),
        confirm: z.boolean().default(false),
        confirmation_token: z.string().optional().describe("Required when confirm=true; returned by the preview call"),
      }),
      annotations: { destructiveHint: true },
    },
    guard(ctx.logger, ({ draft_id, scheduled_at, timezone, confirm, confirmation_token }) =>
      ok(
        confirm
          ? ctx.schedulerService.schedule({
              draftId: draft_id,
              scheduledAt: scheduled_at,
              ...(timezone && { timezone }),
              confirmationToken: confirmation_token ?? "",
            })
          : ctx.schedulerService.previewSchedule({
              draftId: draft_id,
              scheduledAt: scheduled_at,
              ...(timezone && { timezone }),
            }),
      ),
    ),
  );

  server.registerTool(
    "list_scheduled",
    {
      description: "List scheduled posts ordered by earliest publish time.",
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true },
    },
    guard(ctx.logger, () => ok(ctx.schedulerService.list())),
  );

  server.registerTool(
    "cancel_scheduled",
    {
      description: "Cancel a scheduled post and return it to draft status.",
      inputSchema: z.object({ draft_id: z.string() }),
    },
    guard(ctx.logger, ({ draft_id }) => ok(ctx.schedulerService.cancel(draft_id))),
  );
}
