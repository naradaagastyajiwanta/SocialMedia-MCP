import express, { type Express } from "express";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { AppContext } from "../context.js";
import { buildServer } from "../mcp/server.js";
import { toAppError } from "../core/errors.js";
import { isValidToken } from "./auth.js";
import { homePage, privacyPage, termsPage } from "./legal-pages.js";
import { oauthPage } from "./oauth-page.js";
import { uploadPage } from "./upload-page.js";

/** Stateless MCP over HTTP: a fresh server and transport per request. Auth is the secret path token. */
export function createApp(ctx: AppContext, pathToken: string): Express {
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "2mb" }));

  app.get("/healthz", (_req, res) => void res.send("ok"));

  const sendHtml = (res: express.Response, html: string) => {
    res
      .set({
        "Content-Type": "text/html; charset=utf-8",
        "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'",
        "X-Content-Type-Options": "nosniff",
      })
      .send(html);
  };
  app.get("/", (_req, res) => sendHtml(res, homePage(ctx.branding)));
  app.get("/terms", (_req, res) => sendHtml(res, termsPage(ctx.branding)));
  app.get("/privacy", (_req, res) => sendHtml(res, privacyPage(ctx.branding)));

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

  // Browser-friendly upload form for the same one-time token (no terminal/curl needed).
  app.get("/upload/:token", (req, res) => {
    res.set({
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "Content-Security-Policy":
        "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'",
      "X-Content-Type-Options": "nosniff",
    });
    const info = ctx.mediaService.inspectUpload(String(req.params["token"]));
    if (!info) {
      return void res
        .status(404)
        .send(oauthPage("Upload link unavailable", "This upload link was not found, already used, or expired."));
    }
    res.send(uploadPage({ appName: ctx.branding.appName, ...info }));
  });

  // One-time upload link (from the request_upload tool). The token in the path is the credential: never logged, single use.
  app.put("/upload/:token", async (req, res) => {
    res.set("Cache-Control", "no-store");
    const declared = Number(req.headers["content-length"]);
    try {
      const done = await ctx.mediaService.receive(
        String(req.params["token"]),
        req,
        Number.isFinite(declared) ? declared : undefined,
      );
      res
        .status(201)
        .json({ ok: true, size: done.size, note: "Use the publicUrl from request_upload in create_draft." });
    } catch (e) {
      const err = toAppError(e);
      if (err.code === "INTERNAL") ctx.logger.error("upload failed", { error: e });
      const status = err.code === "NOT_FOUND" ? 404 : err.code === "INVALID_INPUT" ? 400 : 500;
      if (!req.complete) res.set("Connection", "close"); // the body was not fully read
      res.status(status).json({ ok: false, error: err.message });
    }
  });

  // Public, unguessable names. Platforms (Instagram) download from here. Range requests are supported.
  app.get("/media/:name", (req, res) => {
    const file = ctx.mediaService.locate(String(req.params["name"]));
    if (!file) return void res.status(404).send("Not found");
    res.sendFile(
      file.filename,
      {
        root: file.root,
        dotfiles: "deny",
        headers: {
          "Content-Type": file.contentType,
          "X-Content-Type-Options": "nosniff",
          "Cache-Control": "private, max-age=300",
        },
      },
      (err) => {
        if (err && !res.headersSent) res.status(404).send("Not found");
      },
    );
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
      const connected = await ctx.oauthService.completeAll(String(req.params["platform"]), state, code);
      const first = connected[0]!;
      const detail =
        connected.length === 1
          ? `${first.platform} ${first.handle} is now connected. You can close this tab and return to Claude.`
          : `Connected ${connected.length} ${first.platform} accounts (${connected.map((a) => a.handle).join(", ")}). You can close this tab and return to Claude.`;
      res.send(oauthPage("Account connected", detail));
    } catch (e) {
      const err = toAppError(e);
      if (err.code === "INTERNAL") ctx.logger.error("oauth callback failed", { error: e });
      res.status(400).send(oauthPage("Connection failed", err.message));
    }
  });

  return app;
}
