import express, { type Express } from "express";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { AppContext } from "../context.js";
import { buildServer } from "../mcp/server.js";
import { toAppError } from "../core/errors.js";
import { isValidToken } from "./auth.js";
import { oauthPage } from "./oauth-page.js";

/** Stateless MCP over HTTP: a fresh server and transport per request. Auth is the secret path token. */
export function createApp(ctx: AppContext, pathToken: string): Express {
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "2mb" }));

  app.get("/healthz", (_req, res) => void res.send("ok"));

  app.all("/mcp/:token", async (req, res) => {
    if (!isValidToken(String(req.params["token"]), pathToken)) return void res.status(404).send("Not found");
    if (req.method !== "POST") return void res.status(405).set("Allow", "POST").send("Method not allowed");
    try {
      const server = buildServer(ctx);
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
      res.on("close", () => {
        void transport.close();
        void server.close();
      });
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (e) {
      ctx.logger.error("request failed", { error: e });
      if (!res.headersSent) res.status(500).send("Internal server error");
    }
  });

  // OAuth redirect target. Protected by the one-time `state`, not by the path token. The URL carries a code, so keep it private.
  app.get("/oauth/:platform/callback", async (req, res) => {
    res.set({
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'",
    });
    const q = req.query;
    const one = (v: unknown): string => (typeof v === "string" ? v : "");
    if (one(q["error"]))
      return void res
        .status(400)
        .send(oauthPage("Connection cancelled", "No account was connected. You can close this tab."));
    const [code, state] = [one(q["code"]), one(q["state"])];
    if (!code || !state)
      return void res.status(400).send(oauthPage("Invalid request", "This link is missing information."));
    try {
      const account = await ctx.oauthService.complete(String(req.params["platform"]), state, code);
      res.send(
        oauthPage(
          "Account connected",
          `${account.platform} ${account.handle} is now connected. You can close this tab and return to Claude.`,
        ),
      );
    } catch (e) {
      const err = toAppError(e);
      if (err.code === "INTERNAL") ctx.logger.error("oauth callback failed", { error: e });
      res.status(400).send(oauthPage("Connection failed", err.message));
    }
  });

  return app;
}
