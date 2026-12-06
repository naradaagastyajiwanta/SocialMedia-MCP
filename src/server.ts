import express from "express";
import { timingSafeEqual } from "node:crypto";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { config } from "./config.js";
import { buildServer } from "./tools.js";

const app = express();
app.use(express.json({ limit: "2mb" }));

const safeEq = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

app.get("/healthz", (_req, res) => void res.send("ok"));

// Stateless: a fresh server + transport per request. Auth = secret path token (same scheme as the other MCPs here).
app.all("/mcp/:token", async (req, res) => {
  if (!safeEq(String(req.params.token), config.pathToken)) return void res.status(404).send("Not found");
  if (req.method !== "POST") return void res.status(405).set("Allow", "POST").send("Method not allowed");
  try {
    const server = buildServer();
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on("close", () => { void transport.close(); void server.close(); });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (e) {
    console.error("request failed:", (e as Error).message);
    if (!res.headersSent) res.status(500).send("Internal server error");
  }
});

app.listen(config.port, config.host, () => console.log(`social-mcp on ${config.host}:${config.port}`));
