import express, { type Express } from "express";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { AppContext } from "../context.js";
import { buildServer } from "../mcp/server.js";
import { isValidToken } from "./auth.js";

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

  return app;
}
