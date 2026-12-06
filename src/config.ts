import { existsSync, readFileSync } from "node:fs";

// Minimal .env loader (no dependency); real env vars win.
if (existsSync(".env")) {
  for (const line of readFileSync(".env", "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, "");
  }
}

export const config = {
  port: Number(process.env.SOCIAL_MCP_PORT ?? 8794),
  host: process.env.SOCIAL_MCP_HOST ?? "127.0.0.1",
  pathToken: process.env.MCP_PATH_TOKEN ?? "",
  encKey: process.env.TOKEN_ENC_KEY ?? "", // 32 bytes, base64
  dbPath: process.env.SOCIAL_MCP_DB ?? "social.db",
};

if (config.pathToken.length < 32) throw new Error("MCP_PATH_TOKEN missing or shorter than 32 chars");
if (Buffer.from(config.encKey, "base64").length !== 32) throw new Error("TOKEN_ENC_KEY must be 32 bytes, base64");
