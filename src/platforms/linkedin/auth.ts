import { AppError } from "../../core/errors.js";
import type { ConnectedAccount, RefreshedToken } from "../../domain/types.js";
import type { PlatformAuth } from "../types.js";
import type { LinkedinApi } from "./api.js";

/** openid+profile identify the member; w_member_social lets the app post for them ("Share on LinkedIn" product). */
export const SCOPES = ["openid", "profile", "w_member_social"];

const nowSeconds = () => Math.floor(Date.now() / 1000);

export interface LinkedinAuthConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}

export function createLinkedinAuth(api: LinkedinApi, cfg: LinkedinAuthConfig): PlatformAuth {
  return {
    // Access tokens last 60 days. Only approved apps receive refresh tokens; the others must reconnect after 60 days.
    requiresRefreshToken: true,

    authorizeUrl: (state) => api.authorizeUrl(cfg.clientId, cfg.redirectUri, state, SCOPES),

    async completeAuthorization(code): Promise<ConnectedAccount> {
      const t = await api.exchangeCode(cfg.clientId, cfg.clientSecret, cfg.redirectUri, code);
      const me = await api.userinfo(t.access_token);
      return {
        externalId: me.sub,
        handle: me.name ?? `member ${me.sub}`,
        accessToken: t.access_token,
        ...(t.refresh_token && { refreshToken: t.refresh_token }),
        expiresAt: nowSeconds() + t.expires_in,
        meta: { name: me.name ?? null },
      };
    },

    async refresh({ refreshToken }): Promise<RefreshedToken> {
      if (!refreshToken)
        throw new AppError("AUTH_EXPIRED", "LinkedIn gave no refresh token for this account; reconnect it");
      const t = await api.refresh(cfg.clientId, cfg.clientSecret, refreshToken);
      return {
        accessToken: t.access_token,
        expiresAt: nowSeconds() + t.expires_in,
        ...(t.refresh_token && { refreshToken: t.refresh_token }),
      };
    },
  };
}
