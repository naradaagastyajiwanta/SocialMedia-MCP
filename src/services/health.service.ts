import type { AdapterMap } from "../platforms/registry.js";
import type { AccountsRepo } from "../store/accounts.repo.js";
import type { TokenService } from "./token.service.js";

const EXPIRING_SOON_SECONDS = 7 * 86_400;

export interface HealthServiceDeps {
  accounts: AccountsRepo;
  adapters: AdapterMap;
  tokens: TokenService;
  now?: () => number;
}

export interface AccountTokenHealth {
  id: string;
  platform: string;
  handle: string;
  status: "healthy" | "expiring_soon" | "expired" | "no_expiry" | "reconnect_required";
  expiresAt: number | null;
  expiresInDays: number | null;
  refreshExpiresAt: number | null;
  refreshExpiresInDays: number | null;
  hasRefreshToken: boolean;
  publishingQuota?: { usage: number; total: number; durationSeconds: number };
  advice?: string;
}

const toDays = (seconds: number | null, nowSec: number): number | null =>
  seconds === null ? null : Math.round(((seconds - nowSec) / 86_400) * 10) / 10;

export function createHealthService({
  accounts,
  adapters,
  tokens,
  now = () => Math.floor(Date.now() / 1000),
}: HealthServiceDeps) {
  return {
    async tokenHealth(opts: { checkQuotas?: boolean } = {}): Promise<{
      checkedAt: string;
      summary: { total: number; healthy: number; attentionNeeded: number };
      accounts: AccountTokenHealth[];
    }> {
      const t = now();
      const items: AccountTokenHealth[] = [];
      for (const account of accounts.list()) {
        const auth = adapters[account.platform]?.auth;
        const hasRefreshToken = Boolean(accounts.getRefreshToken(account.id));
        const refreshExpiresAt = account.refreshExpiresAt ?? null;
        const expiresAt = account.expiresAt;

        let status: AccountTokenHealth["status"] = "healthy";
        let advice: string | undefined;

        if (refreshExpiresAt !== null && refreshExpiresAt <= t) {
          status = "reconnect_required";
          advice = "Refresh token expired; reconnect the account with connect_account.";
        } else if (expiresAt === null) {
          status = "no_expiry";
        } else if (expiresAt <= t) {
          if (auth && (!auth.requiresRefreshToken || hasRefreshToken)) {
            status = "healthy";
            advice = "Access token will auto-refresh on next use.";
          } else {
            status = "expired";
            advice = "Token expired and cannot auto-refresh; reconnect the account.";
          }
        } else if (
          expiresAt - t <= EXPIRING_SOON_SECONDS &&
          (!auth || (auth.requiresRefreshToken && !hasRefreshToken))
        ) {
          status = "expiring_soon";
          advice = `Expires within 7 days with no refresh token; reconnect ${account.platform}/${account.handle} soon.`;
        } else if (refreshExpiresAt !== null && refreshExpiresAt - t <= EXPIRING_SOON_SECONDS) {
          status = "expiring_soon";
          advice = `Refresh token expires within 7 days; reconnect ${account.platform}/${account.handle} soon.`;
        }

        const entry: AccountTokenHealth = {
          id: account.id,
          platform: account.platform,
          handle: account.handle,
          status,
          expiresAt,
          expiresInDays: toDays(expiresAt, t),
          refreshExpiresAt,
          refreshExpiresInDays: toDays(refreshExpiresAt, t),
          hasRefreshToken,
          ...(advice && { advice }),
        };

        if (opts.checkQuotas) {
          const reader = adapters[account.platform]?.read;
          if (reader?.getPublishingLimit) {
            try {
              const accessToken = await tokens.freshAccessToken(account);
              entry.publishingQuota = await reader.getPublishingLimit({ account, accessToken });
            } catch {
              // Non-fatal: quota lookup is best-effort during health checks.
            }
          }
        }
        items.push(entry);
      }

      const attentionNeeded = items.filter((i) => i.status !== "healthy" && i.status !== "no_expiry").length;
      return {
        checkedAt: new Date(t * 1000).toISOString(),
        summary: { total: items.length, healthy: items.length - attentionNeeded, attentionNeeded },
        accounts: items,
      };
    },
  };
}
export type HealthService = ReturnType<typeof createHealthService>;
