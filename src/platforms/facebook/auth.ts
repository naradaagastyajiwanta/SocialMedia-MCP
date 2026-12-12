import { AppError } from "../../core/errors.js";
import type { ConnectedAccount, RefreshedToken } from "../../domain/types.js";
import type { PlatformAuth } from "../types.js";
import type { FacebookApi } from "./api.js";

export const SCOPES = [
  "pages_show_list",
  "pages_read_engagement",
  "pages_manage_posts",
  "pages_read_user_content",
  "read_insights",
];

export interface FacebookAuthConfig {
  appId: string;
  appSecret: string;
  redirectUri: string;
}

export function createFacebookAuth(api: FacebookApi, cfg: FacebookAuthConfig): PlatformAuth {
  return {
    // Page access tokens derived from a long-lived user token do not expire on a schedule,
    // and cannot be refreshed programmatically when invalidated; reconnect is required.
    proactiveRefreshSeconds: 0,
    requiresRefreshToken: true,

    authorizeUrl: (state) => api.authorizeUrl(cfg.appId, cfg.redirectUri, state, SCOPES),

    async completeAuthorization(code): Promise<ConnectedAccount> {
      const short = await api.exchangeCode(cfg.appId, cfg.appSecret, cfg.redirectUri, code);
      const long = await api.toLongLivedUserToken(cfg.appId, cfg.appSecret, short.access_token);
      const { data: pages } = await api.listManagedPages(long.access_token);

      if (pages.length === 0) {
        throw new AppError("INVALID_INPUT", "No Facebook Page was granted. Reconnect and select a Page you manage.");
      }
      if (pages.length > 1) {
        throw new AppError(
          "INVALID_INPUT",
          `Multiple Facebook Pages were granted (${pages.map((p) => p.name).join(", ")}). Reconnect and select only one Page.`,
        );
      }

      const page = pages[0]!;
      return {
        externalId: page.id,
        handle: page.username ? `@${page.username}` : page.name,
        accessToken: page.access_token,
        expiresAt: null,
        meta: {
          pageId: page.id,
          name: page.name,
          username: page.username ?? null,
          category: page.category ?? null,
        },
      };
    },

    refresh(): Promise<RefreshedToken> {
      return Promise.reject(
        new AppError("AUTH_EXPIRED", "Facebook Page token cannot be refreshed automatically; reconnect the account"),
      );
    },
  };
}
