import type { Config } from "../config.js";
import type { PlatformAdapter } from "./types.js";
import { createFacebookAdapter, facebookNotConfigured } from "./facebook/index.js";
import { createInstagramAdapter, instagramNotConfigured } from "./instagram/index.js";
import { createLinkedinAdapter, linkedinNotConfigured } from "./linkedin/index.js";
import { createTiktokAdapter, tiktokNotConfigured } from "./tiktok/index.js";
import { createYoutubeAdapter, youtubeNotConfigured } from "./youtube/index.js";

export type AdapterMap = Readonly<Record<string, PlatformAdapter>>;

export const OAUTH_CALLBACK_PATH = (platform: string): string => `/oauth/${platform}/callback`;

/** Builds the adapters from configuration. Platforms without credentials fall back to a clear "not configured" stub. */
export function buildAdapters(
  config: Pick<Config, "publicBaseUrl" | "instagram" | "youtube" | "linkedin" | "tiktok" | "facebook">,
): AdapterMap {
  const redirect = (platform: string) => `${config.publicBaseUrl ?? ""}${OAUTH_CALLBACK_PATH(platform)}`;
  const ready = Boolean(config.publicBaseUrl);

  const facebook =
    config.facebook && ready
      ? createFacebookAdapter({ ...config.facebook, redirectUri: redirect("facebook") })
      : facebookNotConfigured;
  const instagram =
    config.instagram && ready
      ? createInstagramAdapter({ ...config.instagram, redirectUri: redirect("instagram") })
      : instagramNotConfigured;
  const youtube =
    config.youtube && ready
      ? createYoutubeAdapter({ ...config.youtube, redirectUri: redirect("youtube") })
      : youtubeNotConfigured;
  const linkedin =
    config.linkedin && ready
      ? createLinkedinAdapter({ ...config.linkedin, redirectUri: redirect("linkedin") })
      : linkedinNotConfigured;
  const tiktok =
    config.tiktok && ready
      ? createTiktokAdapter({ ...config.tiktok, redirectUri: redirect("tiktok") })
      : tiktokNotConfigured;

  return Object.fromEntries([facebook, instagram, youtube, linkedin, tiktok].map((a) => [a.platform, a]));
}
