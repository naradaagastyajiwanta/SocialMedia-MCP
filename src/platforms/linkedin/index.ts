import { AppError } from "../../core/errors.js";
import { downloadMedia } from "../../core/media-download.js";
import type { PlatformAdapter } from "../types.js";
import { createLinkedinApi } from "./api.js";
import { createLinkedinAuth, type LinkedinAuthConfig } from "./auth.js";
import { publishToLinkedin, removeFromLinkedin, type Download } from "./publish.js";
import { validateLinkedin } from "./validate.js";

export interface LinkedinAdapterOptions extends LinkedinAuthConfig {
  fetch?: typeof fetch;
  download?: Download;
}

/** Personal profiles via "Share on LinkedIn". No `read`: member analytics need LinkedIn partner approval. */
export function createLinkedinAdapter(opts: LinkedinAdapterOptions): PlatformAdapter {
  const api = createLinkedinApi(opts.fetch ? { fetch: opts.fetch } : {});
  const download = opts.download ?? downloadMedia;
  return {
    platform: "linkedin",
    validate: validateLinkedin,
    publish: ({ account, draft, accessToken }) => publishToLinkedin(api, accessToken, account, draft, download),
    remove: ({ postId, accessToken }) => removeFromLinkedin(api, accessToken, postId),
    auth: createLinkedinAuth(api, opts),
  };
}

export const linkedinNotConfigured: PlatformAdapter = {
  platform: "linkedin",
  validate: validateLinkedin,
  publish: () =>
    Promise.reject(
      new AppError(
        "NOT_IMPLEMENTED",
        "LinkedIn is not configured (set LINKEDIN_CLIENT_ID, LINKEDIN_CLIENT_SECRET, PUBLIC_BASE_URL)",
      ),
    ),
};
