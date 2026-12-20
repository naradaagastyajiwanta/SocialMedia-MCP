import { createHash, randomBytes } from "node:crypto";
import { AppError } from "../core/errors.js";
import type { Logger } from "../core/logger.js";
import type { Account } from "../domain/types.js";
import type { AdapterMap } from "../platforms/registry.js";
import type { AccountsRepo } from "../store/accounts.repo.js";
import type { AuditRepo } from "../store/audit.repo.js";
import type { OAuthStatesRepo } from "../store/oauth-states.repo.js";
import type { TokenService } from "./token.service.js";

const STATE_TTL_SECONDS = 600;
const REFRESH_WINDOW_SECONDS = 7 * 24 * 3600;

export interface OAuthServiceDeps {
  accounts: AccountsRepo;
  states: OAuthStatesRepo;
  audit: AuditRepo;
  adapters: AdapterMap;
  logger: Logger;
  tokens?: TokenService;
}

export function createOAuthService({ accounts, states, audit, adapters, logger, tokens }: OAuthServiceDeps) {
  const authOf = (platform: string) => {
    const auth = adapters[platform]?.auth;
    if (!auth)
      throw new AppError(
        "NOT_IMPLEMENTED",
        `Connecting ${platform} is not available (not implemented or not configured)`,
      );
    return auth;
  };

  return {
    /** Step 1: returns the URL the account owner must open to grant access (with PKCE S256 when supported). */
    begin(platform: string): { authorizeUrl: string; expiresInSeconds: number } {
      const auth = authOf(platform);
      const codeVerifier = auth.usePkce ? randomBytes(32).toString("base64url") : undefined;
      const codeChallenge = codeVerifier ? createHash("sha256").update(codeVerifier).digest("base64url") : undefined;
      const state = states.create(platform, STATE_TTL_SECONDS, codeVerifier);
      return {
        authorizeUrl: auth.authorizeUrl(state, codeChallenge),
        expiresInSeconds: STATE_TTL_SECONDS,
      };
    },

    /** Step 2: called by the OAuth callback. Rejects unknown, reused or expired state. */
    async completeAll(platform: string, state: string, code: string): Promise<Account[]> {
      const auth = authOf(platform);
      const consumed = states.consumeWithVerifier(state, platform);
      if (!consumed.valid) {
        throw new AppError(
          "INVALID_INPUT",
          "This connection link is invalid or expired. Start again with connect_account.",
        );
      }
      const list = auth.completeAuthorizationAll
        ? await auth.completeAuthorizationAll(code, consumed.codeVerifier)
        : [await auth.completeAuthorization(code, consumed.codeVerifier)];
      if (list.length === 0) {
        throw new AppError("INVALID_INPUT", `No ${platform} account was returned during authorization.`);
      }
      const saved: Account[] = [];
      for (const connected of list) {
        const id = accounts.save({
          platform,
          handle: connected.handle,
          externalId: connected.externalId,
          accessToken: connected.accessToken,
          ...(connected.refreshToken && { refreshToken: connected.refreshToken }),
          ...(connected.expiresAt !== null && { expiresAt: connected.expiresAt }),
          ...(connected.refreshExpiresAt !== undefined && { refreshExpiresAt: connected.refreshExpiresAt }),
          meta: connected.meta,
        });
        audit.record("connect_account", { id, platform, handle: connected.handle });
        saved.push(accounts.get(id) as Account);
      }
      return saved;
    },

    async complete(platform: string, state: string, code: string): Promise<Account> {
      const [first] = await this.completeAll(platform, state, code);
      return first as Account;
    },

    /** Refreshes tokens that are about to expire (per-platform window, default one week). A failure on one account never stops the others. */
    async refreshExpiring(nowSeconds = Math.floor(Date.now() / 1000)): Promise<{ refreshed: number; failed: number }> {
      let refreshed = 0;
      let failed = 0;
      for (const account of accounts.list()) {
        const auth = adapters[account.platform]?.auth;
        const window = auth?.proactiveRefreshSeconds ?? REFRESH_WINDOW_SECONDS;
        if (!auth || window === 0 || account.expiresAt === null || account.expiresAt - nowSeconds > window) continue;
        const refreshToken = accounts.getRefreshToken(account.id);
        if (auth.requiresRefreshToken && !refreshToken) continue; // nothing to refresh with: the account must be reconnected
        try {
          if (tokens) {
            await tokens.refreshAccount(account, { reason: "proactive" });
          } else {
            const next = await auth.refresh({
              accessToken: accounts.getAccessToken(account.id),
              ...(refreshToken && { refreshToken }),
            });
            accounts.updateTokens(account.id, next.accessToken, next.expiresAt, next.refreshToken);
            audit.record("refresh_token", { id: account.id, platform: account.platform });
          }
          refreshed++;
        } catch (e) {
          failed++;
          logger.warn("token refresh failed", { accountId: account.id, platform: account.platform, error: e });
        }
      }
      return { refreshed, failed };
    },
  };
}
export type OAuthService = ReturnType<typeof createOAuthService>;
