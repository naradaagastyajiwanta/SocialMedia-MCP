import { existsSync, readFileSync } from "node:fs";
import * as z from "zod";

const schema = z.object({
  MCP_PATH_TOKEN: z.string().min(32, "must be at least 32 characters"),
  TOKEN_ENC_KEY: z.string().refine((v) => Buffer.from(v, "base64").length === 32, "must be 32 bytes, base64"),
  SOCIAL_MCP_PORT: z.coerce.number().int().min(1).max(65535).default(8794),
  SOCIAL_MCP_HOST: z.string().default("127.0.0.1"),
  SOCIAL_MCP_DB: z.string().default("social.db"),
  PUBLIC_BASE_URL: z.url().optional(),
  INSTAGRAM_APP_ID: z.string().min(1).optional(),
  INSTAGRAM_APP_SECRET: z.string().min(1).optional(),
});

export interface Config {
  port: number;
  host: string;
  pathToken: string;
  encKey: string;
  dbPath: string;
  /** Public https origin, used to build OAuth redirect URIs. */
  publicBaseUrl?: string;
  instagram?: { appId: string; appSecret: string };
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
  // `KEY=` lines (as in .env.example) mean "not set", not "empty string".
  const set = Object.fromEntries(Object.entries(env).filter(([, v]) => v !== undefined && v !== ""));
  const parsed = schema.safeParse(set);
  if (!parsed.success) {
    const detail = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Invalid configuration: ${detail}`);
  }
  const v = parsed.data;
  const hasInstagram = v.INSTAGRAM_APP_ID && v.INSTAGRAM_APP_SECRET;
  if ((v.INSTAGRAM_APP_ID || v.INSTAGRAM_APP_SECRET) && !hasInstagram) {
    throw new Error("Invalid configuration: INSTAGRAM_APP_ID and INSTAGRAM_APP_SECRET must be set together");
  }
  if (hasInstagram && !v.PUBLIC_BASE_URL) {
    throw new Error("Invalid configuration: PUBLIC_BASE_URL is required when Instagram is configured");
  }
  return {
    ...(v.PUBLIC_BASE_URL ? { publicBaseUrl: v.PUBLIC_BASE_URL.replace(/\/+$/, "") } : {}),
    ...(hasInstagram
      ? { instagram: { appId: v.INSTAGRAM_APP_ID as string, appSecret: v.INSTAGRAM_APP_SECRET as string } }
      : {}),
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
