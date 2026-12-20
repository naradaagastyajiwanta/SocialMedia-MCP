import { AppError } from "../../core/errors.js";
import type { ConnectedAccount, RefreshedToken } from "../../domain/types.js";
import type { PlatformAuth } from "../types.js";
import { DEFAULT_SERVICE_URL, type BlueskyApi } from "./api.js";

/** Decodes the `exp` claim of a JWT without verifying signature (only used to schedule refresh). */
export function jwtExpiry(jwt: string): number | null {
  try {
    const part = jwt.split(".")[1];
    if (!part) return null;
    const payload = JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as { exp?: unknown };
    return typeof payload.exp === "number" && Number.isFinite(payload.exp) ? payload.exp : null;
  } catch {
    return null;
  }
}

export function createBlueskyAuth(api: BlueskyApi): PlatformAuth & {
  login(input: { identifier: string; appPassword: string; serviceUrl?: string }): Promise<ConnectedAccount>;
} {
  return {
    proactiveRefreshSeconds: 0,
    requiresRefreshToken: true,

    authorizeUrl: () => {
      throw new AppError("NOT_IMPLEMENTED", "Use connect_bluesky (handle + app password) instead of connect_account");
    },
    completeAuthorization: () =>
      Promise.reject(new AppError("NOT_IMPLEMENTED", "Use connect_bluesky instead of OAuth callback")),

    async login({ identifier, appPassword, serviceUrl }): Promise<ConnectedAccount> {
      const target = (serviceUrl || DEFAULT_SERVICE_URL).replace(/\/+$/, "");
      if (!target.startsWith("https://")) {
        throw new AppError("INVALID_INPUT", "Bluesky service_url must use https://");
      }
      const s = await api.createSession(identifier, appPassword, target);
      return {
        externalId: s.did,
        handle: `@${s.handle}`,
        accessToken: s.accessJwt,
        refreshToken: s.refreshJwt,
        expiresAt: jwtExpiry(s.accessJwt),
        refreshExpiresAt: jwtExpiry(s.refreshJwt),
        meta: { did: s.did, handle: s.handle, serviceUrl: target },
      };
    },

    async refresh({ refreshToken }): Promise<RefreshedToken> {
      if (!refreshToken) throw new AppError("AUTH_EXPIRED", "No Bluesky refresh token stored; run connect_bluesky");
      const s = await api.refreshSession(refreshToken);
      return {
        accessToken: s.accessJwt,
        refreshToken: s.refreshJwt,
        expiresAt: jwtExpiry(s.accessJwt),
        refreshExpiresAt: jwtExpiry(s.refreshJwt),
      };
    },
  };
}
