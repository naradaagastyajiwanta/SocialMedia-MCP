import { AppError } from "../../core/errors.js";
import type { ConnectedAccount, RefreshedToken } from "../../domain/types.js";
import type { PlatformAuth } from "../types.js";
import type { YoutubeApi } from "./api.js";

/**
 * upload = publish videos; readonly = channel, videos, statistics;
 * force-ssl = needed by commentThreads.list (live test: readonly gives "insufficient scopes") and by videos.delete.
 */
export const SCOPES = [
  "https://www.googleapis.com/auth/youtube.upload",
  "https://www.googleapis.com/auth/youtube.readonly",
  "https://www.googleapis.com/auth/youtube.force-ssl",
  "https://www.googleapis.com/auth/yt-analytics.readonly",
];

const nowSeconds = () => Math.floor(Date.now() / 1000);

export interface YoutubeAuthConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}

export function createYoutubeAuth(api: YoutubeApi, cfg: YoutubeAuthConfig): PlatformAuth {
  return {
    usePkce: true,
    // Access tokens last about an hour: they are refreshed on demand, just before use, not in the background.
    proactiveRefreshSeconds: 0,
    requiresRefreshToken: true,

    authorizeUrl: (state, codeChallenge) =>
      api.authorizeUrl(cfg.clientId, cfg.redirectUri, state, SCOPES, codeChallenge),

    async completeAuthorization(code, codeVerifier): Promise<ConnectedAccount> {
      const t = await api.exchangeCode(cfg.clientId, cfg.clientSecret, cfg.redirectUri, code, codeVerifier);
      if (!t.refresh_token) {
        throw new AppError(
          "PLATFORM_REJECTED",
          "Google did not return a refresh token. Remove this app at myaccount.google.com/permissions, then connect again.",
        );
      }
      const channel = (await api.myChannel(t.access_token, "snippet")).items[0];
      if (!channel)
        throw new AppError(
          "PLATFORM_REJECTED",
          "This Google account has no YouTube channel. Create one on youtube.com first.",
        );
      const title = channel.snippet?.title ?? channel.id;
      return {
        externalId: channel.id,
        handle: channel.snippet?.customUrl ?? title,
        accessToken: t.access_token,
        refreshToken: t.refresh_token,
        expiresAt: nowSeconds() + t.expires_in,
        meta: { channelId: channel.id, title },
      };
    },

    async refresh({ refreshToken }): Promise<RefreshedToken> {
      if (!refreshToken) throw new AppError("AUTH_EXPIRED", "No refresh token stored, reconnect the account");
      const t = await api.refresh(cfg.clientId, cfg.clientSecret, refreshToken);
      return {
        accessToken: t.access_token,
        expiresAt: nowSeconds() + t.expires_in,
        ...(t.refresh_token && { refreshToken: t.refresh_token }),
      };
    },
  };
}
