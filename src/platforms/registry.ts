import type { Config } from "../config.js";
import type { PlatformAdapter } from "./types.js";
import { createInstagramAdapter, instagramNotConfigured } from "./instagram/index.js";
import { linkedinAdapter } from "./linkedin/index.js";
import { youtubeAdapter } from "./youtube/index.js";

export type AdapterMap = Readonly<Record<string, PlatformAdapter>>;

export const OAUTH_CALLBACK_PATH = (platform: string): string => `/oauth/${platform}/callback`;

/** Builds the adapters from configuration. Platforms without credentials fall back to a clear "not configured" stub. */
export function buildAdapters(config: Pick<Config, "publicBaseUrl" | "instagram">): AdapterMap {
  const instagram =
    config.instagram && config.publicBaseUrl
      ? createInstagramAdapter({
          ...config.instagram,
          redirectUri: `${config.publicBaseUrl}${OAUTH_CALLBACK_PATH("instagram")}`,
        })
      : instagramNotConfigured;
  return Object.fromEntries([instagram, youtubeAdapter, linkedinAdapter].map((a) => [a.platform, a]));
}
