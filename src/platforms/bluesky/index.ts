import { downloadMedia } from "../../core/media-download.js";
import type { PlatformAdapter } from "../types.js";
import { createBlueskyApi } from "./api.js";
import { createBlueskyAuth } from "./auth.js";
import { createBlueskyComments } from "./comments.js";
import { publishToBluesky, removeFromBluesky, type Download } from "./publish.js";
import { createBlueskyReader } from "./read.js";
import { validateBluesky } from "./validate.js";

export interface BlueskyAdapterOptions {
  fetch?: typeof fetch;
  download?: Download;
}

export function createBlueskyAdapter(opts: BlueskyAdapterOptions = {}): PlatformAdapter & {
  login: ReturnType<typeof createBlueskyAuth>["login"];
} {
  const api = createBlueskyApi(opts.fetch ? { fetch: opts.fetch } : {});
  const auth = createBlueskyAuth(api);
  const download = opts.download ?? downloadMedia;
  return {
    platform: "bluesky",
    validate: validateBluesky,
    publish: ({ account, draft, accessToken }) => publishToBluesky(api, accessToken, account, draft, download),
    remove: ({ account, postId, accessToken }) => removeFromBluesky(api, accessToken, account, postId),
    read: createBlueskyReader(api),
    auth,
    comments: createBlueskyComments(api),
    login: (input) => auth.login(input),
  };
}
