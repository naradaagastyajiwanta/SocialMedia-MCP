import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { toAppError } from "../core/errors.js";
import type { Logger } from "../core/logger.js";

export const ok = (value: unknown): CallToolResult => ({
  content: [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value, null, 2) }],
});

/** Wraps a tool handler: AppErrors become readable tool errors, anything else is logged and hidden. */
export function guard<A>(logger: Logger, handler: (args: A) => CallToolResult | Promise<CallToolResult>) {
  return async (args: A): Promise<CallToolResult> => {
    try {
      return await handler(args);
    } catch (e) {
      const err = toAppError(e);
      if (err.code === "INTERNAL") logger.error("tool failed", { error: e });
      return { isError: true, content: [{ type: "text", text: `[${err.code}] ${err.message}` }] };
    }
  };
}
