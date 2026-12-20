import { AppError } from "../../core/errors.js";
import { downloadMedia } from "../../core/media-download.js";
import type { PlatformAdapter } from "../types.js";
import { createYoutubeApi } from "./api.js";
import { createYoutubeAuth, type YoutubeAuthConfig } from "./auth.js";
import { createYoutubeComments } from "./comments.js";
import { publishToYoutube, removeFromYoutube, updateYoutubeVideo, type Download } from "./publish.js";
import { createYoutubeReader } from "./read.js";
import { validateYoutube } from "./validate.js";

export interface YoutubeAdapterOptions extends YoutubeAuthConfig {
  fetch?: typeof fetch;
  download?: Download;
  maxVideoBytes?: number;
}

export function createYoutubeAdapter(opts: YoutubeAdapterOptions): PlatformAdapter {
  const api = createYoutubeApi(opts.fetch ? { fetch: opts.fetch } : {});
  const download = opts.download ?? downloadMedia;
  return {
    platform: "youtube",
    validate: validateYoutube,
    publish: ({ draft, accessToken }) => publishToYoutube(api, accessToken, draft, download, opts.maxVideoBytes),
    updatePost: (input) => updateYoutubeVideo(api, input, download),
    remove: ({ postId, accessToken }) => removeFromYoutube(api, accessToken, postId),
    read: createYoutubeReader(api),
    auth: createYoutubeAuth(api, opts),
    comments: createYoutubeComments(api),
  };
}

/** Used when no Google app is configured: drafts can still be validated, connecting/publishing explains why not. */
export const youtubeNotConfigured: PlatformAdapter = {
  platform: "youtube",
  validate: validateYoutube,
  publish: () =>
    Promise.reject(
      new AppError(
        "NOT_IMPLEMENTED",
        "YouTube is not configured (set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, PUBLIC_BASE_URL)",
      ),
    ),
};
