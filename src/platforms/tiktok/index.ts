import { AppError } from "../../core/errors.js";
import { downloadMedia } from "../../core/media-download.js";
import type { PlatformAdapter } from "../types.js";
import { createTiktokApi } from "./api.js";
import { createTiktokAuth, type TiktokAuthConfig } from "./auth.js";
import { DEFAULT_TUNING, publishToTiktok, type Download, type PublishTuning } from "./publish.js";
import { createTiktokReader } from "./read.js";
import { validateTiktok } from "./validate.js";

export interface TiktokAdapterOptions extends TiktokAuthConfig {
  fetch?: typeof fetch;
  download?: Download;
  tuning?: Partial<PublishTuning>;
  maxVideoBytes?: number;
}

export function createTiktokAdapter(opts: TiktokAdapterOptions): PlatformAdapter {
  const api = createTiktokApi(opts.fetch ? { fetch: opts.fetch } : {});
  const download = opts.download ?? downloadMedia;
  const tuning = { ...DEFAULT_TUNING, ...opts.tuning };
  return {
    platform: "tiktok",
    validate: validateTiktok,
    publish: ({ draft, accessToken }) => publishToTiktok(api, accessToken, draft, download, tuning, opts.maxVideoBytes),
    read: createTiktokReader(api),
    auth: createTiktokAuth(api, opts),
  };
}

/** Used when no TikTok app is configured: drafts can still be validated, connecting/publishing explains why not. */
export const tiktokNotConfigured: PlatformAdapter = {
  platform: "tiktok",
  validate: validateTiktok,
  publish: () =>
    Promise.reject(
      new AppError(
        "NOT_IMPLEMENTED",
        "TikTok is not configured (set TIKTOK_CLIENT_KEY, TIKTOK_CLIENT_SECRET, PUBLIC_BASE_URL)",
      ),
    ),
};
