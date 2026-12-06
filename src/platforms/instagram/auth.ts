import type { ConnectedAccount, RefreshedToken } from "../../domain/types.js";
import type { PlatformAuth } from "../types.js";
import type { InstagramApi } from "./api.js";

/** Scopes of the Instagram API with Instagram Login. Insights scope name: verify in the live test (docs/platforms/instagram.md). */
export const SCOPES = [
  "instagram_business_basic",
  "instagram_business_content_publish",
  "instagram_business_manage_comments",
  "instagram_business_manage_insights",
];

const nowSeconds = () => Math.floor(Date.now() / 1000);

export interface InstagramAuthConfig {
  appId: string;
  appSecret: string;
  redirectUri: string;
}

export function createInstagramAuth(api: InstagramApi, cfg: InstagramAuthConfig): PlatformAuth {
  return {
    authorizeUrl: (state) => api.authorizeUrl(cfg.appId, cfg.redirectUri, state, SCOPES),

    async completeAuthorization(code): Promise<ConnectedAccount> {
      const short = await api.exchangeCode(cfg.appId, cfg.appSecret, cfg.redirectUri, code);
      const long = await api.toLongLived(cfg.appSecret, short.access_token);
      const me = await api.me(long.access_token, "user_id,username,account_type");
      return {
        externalId: me.user_id ?? me.id ?? short.user_id,
        handle: `@${me.username}`,
        accessToken: long.access_token,
        expiresAt: nowSeconds() + long.expires_in,
        meta: { username: me.username, accountType: me.account_type ?? null },
      };
    },

    async refresh({ accessToken }): Promise<RefreshedToken> {
      const r = await api.refresh(accessToken);
      return { accessToken: r.access_token, expiresAt: nowSeconds() + r.expires_in };
    },
  };
}
