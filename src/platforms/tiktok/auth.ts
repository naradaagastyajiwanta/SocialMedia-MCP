import { AppError } from "../../core/errors.js";
import type { ConnectedAccount, RefreshedToken } from "../../domain/types.js";
import type { PlatformAuth } from "../types.js";
import type { TiktokApi } from "./api.js";

export const SCOPES = [
  "user.info.basic",
  "user.info.profile",
  "user.info.stats",
  "video.list",
  "video.publish",
  "video.upload",
];

const nowSeconds = () => Math.floor(Date.now() / 1000);

export interface TiktokAuthConfig {
  clientKey: string;
  clientSecret: string;
  redirectUri: string;
}

export function createTiktokAuth(api: TiktokApi, cfg: TiktokAuthConfig): PlatformAuth {
  return {
    // TikTok rotates refresh_token on every refresh; refreshing only on-demand avoids concurrent background rotation races.
    proactiveRefreshSeconds: 0,
    requiresRefreshToken: true,

    authorizeUrl: (state) => api.authorizeUrl(cfg.clientKey, cfg.redirectUri, state, SCOPES),

    async completeAuthorization(code): Promise<ConnectedAccount> {
      const t = await api.exchangeCode(cfg.clientKey, cfg.clientSecret, cfg.redirectUri, code);
      if (!t.refresh_token) {
        throw new AppError(
          "PLATFORM_REJECTED",
          "TikTok did not return a refresh token. Revoke this app in TikTok settings and connect again.",
        );
      }
      const user = await api.userInfo(t.access_token, "open_id,username,display_name");
      return {
        externalId: user.open_id,
        handle: user.username ? `@${user.username}` : (user.display_name ?? user.open_id),
        accessToken: t.access_token,
        refreshToken: t.refresh_token,
        expiresAt: nowSeconds() + t.expires_in,
        refreshExpiresAt: t.refresh_expires_in ? nowSeconds() + t.refresh_expires_in : null,
        meta: {
          openId: user.open_id,
          username: user.username ?? null,
          displayName: user.display_name ?? null,
        },
      };
    },

    async refresh({ refreshToken }): Promise<RefreshedToken> {
      if (!refreshToken) throw new AppError("AUTH_EXPIRED", "No refresh token stored, reconnect the account");
      const t = await api.refresh(cfg.clientKey, cfg.clientSecret, refreshToken);
      return {
        accessToken: t.access_token,
        expiresAt: nowSeconds() + t.expires_in,
        ...(t.refresh_token && { refreshToken: t.refresh_token }),
        ...(t.refresh_expires_in && { refreshExpiresAt: nowSeconds() + t.refresh_expires_in }),
      };
    },
  };
}
