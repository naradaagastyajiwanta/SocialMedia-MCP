import { existsSync, readFileSync } from "node:fs";
import * as z from "zod";

const schema = z.object({
  MCP_PATH_TOKEN: z.string().min(32, "must be at least 32 characters"),
  TOKEN_ENC_KEY: z.string().refine((v) => Buffer.from(v, "base64").length === 32, "must be 32 bytes, base64"),
  SOCIAL_MCP_PORT: z.coerce.number().int().min(1).max(65535).default(8794),
  SOCIAL_MCP_HOST: z.string().default("127.0.0.1"),
  SOCIAL_MCP_DB: z.string().default("social.db"),
});

export interface Config {
  port: number;
  host: string;
  pathToken: string;
  encKey: string;
  dbPath: string;
}

/** Parse a `.env` file body. Real environment variables take precedence over it. */
export function parseEnvFile(body: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of body.split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m?.[1]) out[m[1]] = (m[2] ?? "").replace(/^['"]|['"]$/g, "");
  }
  return out;
}

/** The only place that reads the environment. Throws one readable error listing every bad variable. */
export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const detail = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Invalid configuration: ${detail}`);
  }
  const v = parsed.data;
  return {
    port: v.SOCIAL_MCP_PORT,
    host: v.SOCIAL_MCP_HOST,
    pathToken: v.MCP_PATH_TOKEN,
    encKey: v.TOKEN_ENC_KEY,
    dbPath: v.SOCIAL_MCP_DB,
  };
}

export function loadConfigFromProcess(envFile = ".env"): Config {
  const fromFile = existsSync(envFile) ? parseEnvFile(readFileSync(envFile, "utf8")) : {};
  return loadConfig({ ...fromFile, ...process.env });
}
