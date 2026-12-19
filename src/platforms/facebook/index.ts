import { AppError } from "../../core/errors.js";
import type { PlatformAdapter } from "../types.js";
import { createFacebookApi } from "./api.js";
import { createFacebookAuth, type FacebookAuthConfig } from "./auth.js";
import { createFacebookComments } from "./comments.js";
import { DEFAULT_TUNING, publishToFacebook, removeFromFacebook, type PublishTuning } from "./publish.js";
import { createFacebookReader } from "./read.js";
import { validateFacebook } from "./validate.js";

export interface FacebookAdapterOptions extends FacebookAuthConfig {
  fetch?: typeof fetch;
  tuning?: Partial<PublishTuning>;
}

export function createFacebookAdapter(opts: FacebookAdapterOptions): PlatformAdapter {
  const api = createFacebookApi(opts.fetch ? { fetch: opts.fetch } : {});
  const tuning = { ...DEFAULT_TUNING, ...opts.tuning };
  return {
    platform: "facebook",
    validate: validateFacebook,
    publish({ account, draft, accessToken }) {
      if (!account.externalId)
        return Promise.reject(new AppError("INVALID_INPUT", "Facebook Page account has no id; reconnect it"));
      return publishToFacebook(api, { pageId: account.externalId, accessToken }, draft, tuning);
    },
    remove: ({ postId, accessToken }) => removeFromFacebook(api, accessToken, postId),
    read: createFacebookReader(api),
    auth: createFacebookAuth(api, opts),
    comments: createFacebookComments(api),
  };
}

/** Used when no Facebook app is configured: drafts can still be validated, connecting/publishing explains why not. */
export const facebookNotConfigured: PlatformAdapter = {
  platform: "facebook",
  validate: validateFacebook,
  publish: () =>
    Promise.reject(
      new AppError(
        "NOT_IMPLEMENTED",
        "Facebook is not configured (set FACEBOOK_APP_ID, FACEBOOK_APP_SECRET, PUBLIC_BASE_URL)",
      ),
    ),
};
