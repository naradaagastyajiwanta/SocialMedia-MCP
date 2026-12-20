import { existsSync, readFileSync } from "node:fs";
import * as z from "zod";

const schema = z.object({
  MCP_PATH_TOKEN: z.string().min(32, "must be at least 32 characters"),
  TOKEN_ENC_KEY: z.string().refine((v) => Buffer.from(v, "base64").length === 32, "must be 32 bytes, base64"),
  TOKEN_ENC_KEY_PREV: z
    .string()
    .refine((v) => Buffer.from(v, "base64").length === 32, "must be 32 bytes, base64")
    .optional(),
  SOCIAL_MCP_PORT: z.coerce.number().int().min(1).max(65535).default(8794),
  SOCIAL_MCP_HOST: z.string().default("127.0.0.1"),
  SOCIAL_MCP_DB: z.string().default("social.db"),
  PUBLIC_BASE_URL: z.url().optional(),
  SOCIAL_MCP_MEDIA_DIR: z.string().default("data/media"),
  SOCIAL_MCP_MEDIA_MAX_MB: z.coerce.number().int().min(1).max(2000).default(300),
  SOCIAL_MCP_MEDIA_KEEP_HOURS: z.coerce.number().int().min(1).max(720).default(24),
  SOCIAL_MCP_SCHEDULER_INTERVAL_SEC: z.coerce.number().int().min(5).max(3600).default(30),
  SOCIAL_MCP_WEBHOOK_URL: z
    .url()
    .refine((v) => v.startsWith("https://"), "must use https://")
    .optional(),
  APP_NAME: z.string().min(1).max(80).default("SocialMedia-MCP"),
  CONTACT_EMAIL: z.string().min(3).max(200).optional(),
  INSTAGRAM_APP_ID: z.string().min(1).optional(),
  INSTAGRAM_APP_SECRET: z.string().min(1).optional(),
  GOOGLE_CLIENT_ID: z.string().min(1).optional(),
  GOOGLE_CLIENT_SECRET: z.string().min(1).optional(),
  LINKEDIN_CLIENT_ID: z.string().min(1).optional(),
  LINKEDIN_CLIENT_SECRET: z.string().min(1).optional(),
  TIKTOK_CLIENT_KEY: z.string().min(1).optional(),
  TIKTOK_CLIENT_SECRET: z.string().min(1).optional(),
  FACEBOOK_APP_ID: z.string().min(1).optional(),
  FACEBOOK_APP_SECRET: z.string().min(1).optional(),
  THREADS_APP_ID: z.string().min(1).optional(),
  THREADS_APP_SECRET: z.string().min(1).optional(),
});

export interface Config {
  port: number;
  host: string;
  pathToken: string;
  encKey: string;
  encKeyPrev?: string;
  dbPath: string;
  mediaDir: string;
  mediaMaxBytes: number;
  mediaKeepSeconds: number;
  schedulerIntervalSeconds: number;
  webhookUrl?: string;
  /** Public https origin, used to build OAuth redirect URIs. */
  publicBaseUrl?: string;
  appName: string;
  contactEmail?: string;
  instagram?: { appId: string; appSecret: string };
  youtube?: { clientId: string; clientSecret: string };
  linkedin?: { clientId: string; clientSecret: string };
  tiktok?: { clientKey: string; clientSecret: string };
  facebook?: { appId: string; appSecret: string };
  threads?: { appId: string; appSecret: string };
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
  const instagram = credentials(
    "Instagram",
    v.INSTAGRAM_APP_ID,
    v.INSTAGRAM_APP_SECRET,
    "INSTAGRAM_APP_ID",
    "INSTAGRAM_APP_SECRET",
  );
  const youtube = credentials(
    "YouTube",
    v.GOOGLE_CLIENT_ID,
    v.GOOGLE_CLIENT_SECRET,
    "GOOGLE_CLIENT_ID",
    "GOOGLE_CLIENT_SECRET",
  );
  const linkedin = credentials(
    "LinkedIn",
    v.LINKEDIN_CLIENT_ID,
    v.LINKEDIN_CLIENT_SECRET,
    "LINKEDIN_CLIENT_ID",
    "LINKEDIN_CLIENT_SECRET",
  );
  const tiktok = credentials(
    "TikTok",
    v.TIKTOK_CLIENT_KEY,
    v.TIKTOK_CLIENT_SECRET,
    "TIKTOK_CLIENT_KEY",
    "TIKTOK_CLIENT_SECRET",
  );
  const facebook = credentials(
    "Facebook",
    v.FACEBOOK_APP_ID,
    v.FACEBOOK_APP_SECRET,
    "FACEBOOK_APP_ID",
    "FACEBOOK_APP_SECRET",
  );
  const threads = credentials(
    "Threads",
    v.THREADS_APP_ID,
    v.THREADS_APP_SECRET,
    "THREADS_APP_ID",
    "THREADS_APP_SECRET",
  );
  if ((instagram || youtube || linkedin || tiktok || facebook || threads) && !v.PUBLIC_BASE_URL) {
    throw new Error(
      "Invalid configuration: PUBLIC_BASE_URL is required when a platform is configured (OAuth redirect URIs)",
    );
  }
  return {
    port: v.SOCIAL_MCP_PORT,
    host: v.SOCIAL_MCP_HOST,
    pathToken: v.MCP_PATH_TOKEN,
    encKey: v.TOKEN_ENC_KEY,
    ...(v.TOKEN_ENC_KEY_PREV && { encKeyPrev: v.TOKEN_ENC_KEY_PREV }),
    dbPath: v.SOCIAL_MCP_DB,
    mediaDir: v.SOCIAL_MCP_MEDIA_DIR,
    mediaMaxBytes: v.SOCIAL_MCP_MEDIA_MAX_MB * 1048576,
    mediaKeepSeconds: v.SOCIAL_MCP_MEDIA_KEEP_HOURS * 3600,
    schedulerIntervalSeconds: v.SOCIAL_MCP_SCHEDULER_INTERVAL_SEC,
    ...(v.SOCIAL_MCP_WEBHOOK_URL && { webhookUrl: v.SOCIAL_MCP_WEBHOOK_URL }),
    ...(v.PUBLIC_BASE_URL && { publicBaseUrl: v.PUBLIC_BASE_URL.replace(/\/+$/, "") }),
    appName: v.APP_NAME,
    ...(v.CONTACT_EMAIL && { contactEmail: v.CONTACT_EMAIL }),
    ...(instagram && { instagram: { appId: instagram.id, appSecret: instagram.secret } }),
    ...(youtube && { youtube: { clientId: youtube.id, clientSecret: youtube.secret } }),
    ...(linkedin && { linkedin: { clientId: linkedin.id, clientSecret: linkedin.secret } }),
    ...(tiktok && { tiktok: { clientKey: tiktok.id, clientSecret: tiktok.secret } }),
    ...(facebook && { facebook: { appId: facebook.id, appSecret: facebook.secret } }),
    ...(threads && { threads: { appId: threads.id, appSecret: threads.secret } }),
  };
}

/** An id and a secret go together: both set, or neither. */
function credentials(
  label: string,
  id: string | undefined,
  secret: string | undefined,
  idName: string,
  secretName: string,
) {
  if (!id && !secret) return undefined;
  if (!id || !secret)
    throw new Error(`Invalid configuration: ${idName} and ${secretName} must be set together (${label})`);
  return { id, secret };
}

export function loadConfigFromProcess(envFile = ".env"): Config {
  const fromFile = existsSync(envFile) ? parseEnvFile(readFileSync(envFile, "utf8")) : {};
  return loadConfig({ ...fromFile, ...process.env });
}
