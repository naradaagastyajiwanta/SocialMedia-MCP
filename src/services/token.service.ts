import { AppError } from "../core/errors.js";
import type { Logger } from "../core/logger.js";
import type { Account } from "../domain/types.js";
import type { AdapterMap } from "../platforms/registry.js";
import type { AccountsRepo } from "../store/accounts.repo.js";
import type { AuditRepo } from "../store/audit.repo.js";

/** Refresh when fewer than this many seconds remain, so a token never expires mid-request. */
const SKEW_SECONDS = 120;

export interface TokenServiceDeps {
  accounts: AccountsRepo;
  adapters: AdapterMap;
  audit: AuditRepo;
  logger: Logger;
  now?: () => number;
}

/** Hands out an access token that is valid right now, refreshing it first when needed. */
export function createTokenService({
  accounts,
  adapters,
  audit,
  logger,
  now = () => Math.floor(Date.now() / 1000),
}: TokenServiceDeps) {
  const inFlight = new Map<string, Promise<string>>();

  async function refresh(account: Account, opts: { reason?: string; strict?: boolean } = {}): Promise<string> {
    const current = accounts.getAccessToken(account.id);
    const expired = account.expiresAt !== null && account.expiresAt <= now();
    const refreshToken = accounts.getRefreshToken(account.id);
    const auth = adapters[account.platform]?.auth;

    const reconnect = () =>
      new AppError("AUTH_EXPIRED", `${account.platform} ${account.handle}: token expired, reconnect the account`);
    if (!auth || (auth.requiresRefreshToken && !refreshToken)) {
      if (expired || opts.strict) throw reconnect();
      return current;
    }
    try {
      const next = await auth.refresh({ accessToken: current, ...(refreshToken && { refreshToken }) });
      accounts.updateTokens(account.id, next.accessToken, next.expiresAt, next.refreshToken, next.refreshExpiresAt);
      audit.record("refresh_token", { id: account.id, platform: account.platform, on: opts.reason ?? "demand" });
      return next.accessToken;
    } catch (e) {
      if (opts.strict) throw e;
      logger.warn("on-demand token refresh failed", { accountId: account.id, platform: account.platform, error: e });
      if (expired || (e instanceof AppError && e.code === "AUTH_EXPIRED")) throw reconnect();
      return current; // still valid for a little while; let the real call decide
    }
  }

  return {
    /** Refreshes through the shared per-account lock so background and on-demand callers never race. */
    async refreshAccount(account: Account, opts?: { reason?: string }): Promise<string> {
      const pending =
        inFlight.get(account.id) ??
        refresh(account, { reason: opts?.reason ?? "proactive", strict: true }).finally(() =>
          inFlight.delete(account.id),
        );
      inFlight.set(account.id, pending);
      return pending;
    },

    async freshAccessToken(account: Account): Promise<string> {
      if (account.expiresAt === null || account.expiresAt - now() > SKEW_SECONDS)
        return accounts.getAccessToken(account.id);
      const pending = inFlight.get(account.id) ?? refresh(account).finally(() => inFlight.delete(account.id));
      inFlight.set(account.id, pending);
      return pending;
    },
  };
}
export type TokenService = ReturnType<typeof createTokenService>;
