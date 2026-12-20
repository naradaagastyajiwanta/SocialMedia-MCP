import type { ConnectedAccount, RefreshedToken } from "../../domain/types.js";
import type { PlatformAuth } from "../types.js";
import type { ThreadsApi } from "./api.js";

export const SCOPES = [
  "threads_basic",
  "threads_content_publish",
  "threads_manage_replies",
  "threads_read_replies",
  "threads_manage_insights",
  "threads_delete",
];

const nowSeconds = () => Math.floor(Date.now() / 1000);

export interface ThreadsAuthConfig {
  appId: string;
  appSecret: string;
  redirectUri: string;
}

export function createThreadsAuth(api: ThreadsApi, cfg: ThreadsAuthConfig): PlatformAuth {
  return {
    authorizeUrl: (state) => api.authorizeUrl(cfg.appId, cfg.redirectUri, state, SCOPES),

    async completeAuthorization(code): Promise<ConnectedAccount> {
      const short = await api.exchangeCode(cfg.appId, cfg.appSecret, cfg.redirectUri, code);
      const long = await api.toLongLived(cfg.appSecret, short.access_token);
      const me = await api.me(long.access_token);
      return {
        externalId: me.id,
        handle: `@${me.username}`,
        accessToken: long.access_token,
        expiresAt: nowSeconds() + long.expires_in,
        meta: { username: me.username, name: me.name ?? null },
      };
    },

    async refresh({ accessToken }): Promise<RefreshedToken> {
      const r = await api.refresh(accessToken);
      return { accessToken: r.access_token, expiresAt: nowSeconds() + r.expires_in };
    },
  };
}
