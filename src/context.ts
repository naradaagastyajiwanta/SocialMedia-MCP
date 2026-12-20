import type { Config } from "./config.js";
import type { ConnectedAccount } from "./domain/types.js";
import { createCrypto } from "./core/crypto.js";
import { createLogger, type Logger } from "./core/logger.js";
import { downloadMedia } from "./core/media-download.js";
import { createWebhookNotifier } from "./core/webhook.js";
import { buildAdapters, type AdapterMap } from "./platforms/registry.js";
import { createMediaService } from "./services/media.service.js";
import { createAccountService } from "./services/account.service.js";
import { createAnalyticsService } from "./services/analytics.service.js";
import { createCommentService } from "./services/comment.service.js";
import { createDeleteService } from "./services/delete.service.js";
import { createDraftService } from "./services/draft.service.js";
import { createHealthService } from "./services/health.service.js";
import { createOAuthService } from "./services/oauth.service.js";
import { createPublishService } from "./services/publish.service.js";
import { createReadService } from "./services/read.service.js";
import { createSchedulerService } from "./services/scheduler.service.js";
import { createTokenService } from "./services/token.service.js";
import { createUpdatePostService } from "./services/update-post.service.js";
import { createAccountsRepo } from "./store/accounts.repo.js";
import { createAuditRepo } from "./store/audit.repo.js";
import { createConfirmationsRepo } from "./store/confirmations.repo.js";
import { openDb } from "./store/db.js";
import { createDraftsRepo } from "./store/drafts.repo.js";
import { createOAuthStatesRepo } from "./store/oauth-states.repo.js";
import { createSnapshotsRepo } from "./store/snapshots.repo.js";
import { createUploadsRepo } from "./store/uploads.repo.js";

/** The single place where dependencies are wired together. Tests build their own with fakes. */
export function createContext(
  config: Pick<
    Config,
    "dbPath" | "encKey" | "publicBaseUrl" | "instagram" | "youtube" | "linkedin" | "tiktok" | "facebook"
  > &
    Partial<
      Pick<
        Config,
        | "encKeyPrev"
        | "mediaDir"
        | "mediaMaxBytes"
        | "mediaKeepSeconds"
        | "appName"
        | "contactEmail"
        | "webhookUrl"
        | "schedulerIntervalSeconds"
        | "threads"
      >
    >,
  overrides: { adapters?: AdapterMap; logger?: Logger } = {},
) {
  const logger = overrides.logger ?? createLogger();
  const db = openDb(config.dbPath);
  const crypto = createCrypto(config.encKey, config.encKeyPrev);
  const accounts = createAccountsRepo(db, crypto);
  const drafts = createDraftsRepo(db);
  const audit = createAuditRepo(db);
  const confirmations = createConfirmationsRepo(db);
  const states = createOAuthStatesRepo(db);
  const snapshots = createSnapshotsRepo(db);
  const uploads = createUploadsRepo(db);
  const mediaService = createMediaService({
    uploads,
    audit,
    dir: config.mediaDir ?? "data/media",
    maxBytes: config.mediaMaxBytes ?? 300 * 1048576,
    retentionSeconds: config.mediaKeepSeconds ?? 24 * 3600,
    ...(config.publicBaseUrl && { publicBaseUrl: config.publicBaseUrl }),
  });
  const adapters =
    overrides.adapters ??
    buildAdapters(config, {
      download: async (url, opts) =>
        (await mediaService.openLocalMedia(url, opts.maxBytes)) ?? downloadMedia(url, opts),
    });
  const tokens = createTokenService({ accounts, adapters, audit, logger });
  const webhook = createWebhookNotifier(config.webhookUrl, logger);
  const publishService = createPublishService({ accounts, drafts, audit, adapters, logger, tokens, confirmations });
  const bsky = adapters["bluesky"];
  const blueskyLogin =
    bsky && "login" in bsky && typeof bsky.login === "function"
      ? (bsky.login as (input: {
          identifier: string;
          appPassword: string;
          serviceUrl?: string;
        }) => Promise<ConnectedAccount>)
      : undefined;
  return {
    logger,
    branding: {
      appName: config.appName ?? "SocialMedia-MCP",
      ...(config.publicBaseUrl && { publicBaseUrl: config.publicBaseUrl }),
      ...(config.contactEmail && { contactEmail: config.contactEmail }),
    },
    accounts,
    drafts,
    audit,
    confirmations,
    snapshots,
    tokens,
    mediaService,
    draftService: createDraftService({ accounts, drafts, audit, adapters }),
    publishService,
    schedulerService: createSchedulerService({
      accounts,
      drafts,
      audit,
      confirmations,
      mediaService,
      publishService,
      logger,
      webhook,
    }),
    healthService: createHealthService({ accounts, adapters, tokens }),
    analyticsService: createAnalyticsService({ accounts, drafts, snapshots, adapters, tokens }),
    updatePostService: createUpdatePostService({ accounts, drafts, audit, adapters, tokens, confirmations }),
    accountService: createAccountService({
      accounts,
      drafts,
      audit,
      confirmations,
      ...(blueskyLogin && { blueskyLogin }),
    }),
    commentService: createCommentService({ accounts, adapters, audit, tokens, confirmations }),
    deleteService: createDeleteService({ accounts, drafts, audit, adapters, tokens, confirmations }),
    readService: createReadService({ accounts, adapters, tokens }),
    oauthService: createOAuthService({ accounts, states, audit, adapters, logger, tokens }),
    close: () => db.close(),
  };
}
export type AppContext = ReturnType<typeof createContext>;
