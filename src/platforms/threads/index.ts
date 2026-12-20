import { AppError } from "../../core/errors.js";
import type { PlatformAdapter } from "../types.js";
import { createThreadsApi } from "./api.js";
import { createThreadsAuth, type ThreadsAuthConfig } from "./auth.js";
import { createThreadsComments } from "./comments.js";
import { DEFAULT_TUNING, publishToThreads, removeFromThreads, type PublishTuning } from "./publish.js";
import { createThreadsReader } from "./read.js";
import { validateThreads } from "./validate.js";

export interface ThreadsAdapterOptions extends ThreadsAuthConfig {
  fetch?: typeof fetch;
  tuning?: Partial<PublishTuning>;
}

export function createThreadsAdapter(opts: ThreadsAdapterOptions): PlatformAdapter {
  const api = createThreadsApi(opts.fetch ? { fetch: opts.fetch } : {});
  const tuning = { ...DEFAULT_TUNING, ...opts.tuning };
  return {
    platform: "threads",
    validate: validateThreads,
    publish({ account, draft, accessToken }) {
      if (!account.externalId) throw new AppError("INVALID_INPUT", "Threads account has no id; reconnect it");
      return publishToThreads(api, { userId: account.externalId, accessToken }, draft, tuning);
    },
    remove: ({ postId, accessToken }) => removeFromThreads(api, accessToken, postId),
    read: createThreadsReader(api),
    auth: createThreadsAuth(api, opts),
    comments: createThreadsComments(api),
  };
}

export const threadsNotConfigured: PlatformAdapter = {
  platform: "threads",
  validate: validateThreads,
  publish: () =>
    Promise.reject(
      new AppError(
        "NOT_IMPLEMENTED",
        "Threads is not configured (set THREADS_APP_ID, THREADS_APP_SECRET, PUBLIC_BASE_URL)",
      ),
    ),
};
