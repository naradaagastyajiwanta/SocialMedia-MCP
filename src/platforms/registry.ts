import type { PlatformAdapter } from "./types.js";
import { instagramAdapter } from "./instagram/index.js";
import { linkedinAdapter } from "./linkedin/index.js";
import { youtubeAdapter } from "./youtube/index.js";

export type AdapterMap = Readonly<Record<string, PlatformAdapter>>;

export const defaultAdapters: AdapterMap = Object.fromEntries(
  [instagramAdapter, youtubeAdapter, linkedinAdapter].map((a) => [a.platform, a]),
);
