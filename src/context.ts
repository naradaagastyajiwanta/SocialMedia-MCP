import type { Config } from "./config.js";
import { createCrypto } from "./core/crypto.js";
import { createLogger, type Logger } from "./core/logger.js";
import { defaultAdapters, type AdapterMap } from "./platforms/registry.js";
import { createDraftService } from "./services/draft.service.js";
import { createPublishService } from "./services/publish.service.js";
import { createAccountsRepo } from "./store/accounts.repo.js";
import { createAuditRepo } from "./store/audit.repo.js";
import { openDb } from "./store/db.js";
import { createDraftsRepo } from "./store/drafts.repo.js";

/** The single place where dependencies are wired together. Tests build their own with fakes. */
export function createContext(
  config: Pick<Config, "dbPath" | "encKey">,
  overrides: { adapters?: AdapterMap; logger?: Logger } = {},
) {
  const logger = overrides.logger ?? createLogger();
  const adapters = overrides.adapters ?? defaultAdapters;
  const db = openDb(config.dbPath);
  const crypto = createCrypto(config.encKey);
  const accounts = createAccountsRepo(db, crypto);
  const drafts = createDraftsRepo(db);
  const audit = createAuditRepo(db);
  return {
    logger,
    accounts,
    drafts,
    audit,
    draftService: createDraftService({ accounts, drafts, audit, adapters }),
    publishService: createPublishService({ accounts, drafts, audit, adapters, logger }),
    close: () => db.close(),
  };
}
export type AppContext = ReturnType<typeof createContext>;
