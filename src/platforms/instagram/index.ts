import { AppError } from "../../core/errors.js";
import type { PlatformAdapter } from "../types.js";
import { createInstagramApi } from "./api.js";
import { createInstagramAuth, type InstagramAuthConfig } from "./auth.js";
import { createInstagramComments } from "./comments.js";
import { DEFAULT_TUNING, publishToInstagram, type PublishTuning } from "./publish.js";
import { createInstagramReader } from "./read.js";
import { validateInstagram } from "./validate.js";

export interface InstagramAdapterOptions extends InstagramAuthConfig {
  fetch?: typeof fetch;
  tuning?: Partial<PublishTuning>;
}

export function createInstagramAdapter(opts: InstagramAdapterOptions): PlatformAdapter {
  const api = createInstagramApi(opts.fetch ? { fetch: opts.fetch } : {});
  const tuning = { ...DEFAULT_TUNING, ...opts.tuning };
  return {
    platform: "instagram",
    validate: validateInstagram,
    publish({ account, draft, accessToken }) {
      if (!account.externalId)
        return Promise.reject(new AppError("INVALID_INPUT", "Instagram account has no id; reconnect it"));
      return publishToInstagram(api, { igId: account.externalId, accessToken }, draft, tuning);
    },
    read: createInstagramReader(api),
    auth: createInstagramAuth(api, opts),
    comments: createInstagramComments(api),
  };
}

/** Used when no Instagram app is configured: drafts can still be validated, connecting/publishing explains why not. */
export const instagramNotConfigured: PlatformAdapter = {
  platform: "instagram",
  validate: validateInstagram,
  publish: () =>
    Promise.reject(
      new AppError(
        "NOT_IMPLEMENTED",
        "Instagram is not configured (set INSTAGRAM_APP_ID, INSTAGRAM_APP_SECRET, PUBLIC_BASE_URL)",
      ),
    ),
};
