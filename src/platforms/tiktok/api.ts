import type * as z from "zod";
import { AppError } from "../../core/errors.js";
import { httpJson, httpRequest } from "../../core/http-client.js";
import { describeShape } from "../../core/shape.js";
import * as schema from "./schemas.js";

const AUTHORIZE = "https://www.tiktok.com/v2/auth/authorize/";
const TOKEN = "https://open.tiktokapis.com/v2/oauth/token/";
const API = "https://open.tiktokapis.com/v2";

function mapApiErrorObject(
  status: number,
  err: { code: string; message?: string | undefined; log_id?: string | undefined },
): AppError {
  const { code, message, log_id: logId } = err;
  const text = (message ?? "no details").slice(0, 300);
  const trace = logId ? ` [log_id: ${logId}]` : "";

  if (code === "access_token_invalid" || status === 401)
    return new AppError("AUTH_EXPIRED", `TikTok token invalid or expired, reconnect the account (${text})${trace}`);
  if (code === "rate_limit_exceeded" || status === 429)
    return new AppError("RATE_LIMITED", `TikTok rate limit reached (${text})${trace}`);
  if (code === "scope_not_authorized" || code === "scope_permission_missed")
    return new AppError(
      "PLATFORM_REJECTED",
      `TikTok access is missing a permission; reconnect the account (${text})${trace}`,
    );
  if (code === "unaudited_client_can_only_post_to_private_accounts")
    return new AppError(
      "PLATFORM_REJECTED",
      `TikTok app is not audited yet: direct posts only work with privacy="SELF_ONLY" on a private TikTok account, or use options.mode="inbox" (${text})${trace}`,
    );
  return new AppError("PLATFORM_REJECTED", `TikTok rejected the request [${code}]: ${text}${trace}`);
}

export function mapTiktokError(status: number, body: string): AppError | undefined {
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    return undefined;
  }

  const oauth = schema.oauthError.safeParse(json);
  if (oauth.success) {
    const { error, error_description: desc, log_id: logId } = oauth.data;
    const trace = logId ? ` [log_id: ${logId}]` : "";
    if (error === "invalid_grant" || error === "access_token_invalid")
      return new AppError(
        "AUTH_EXPIRED",
        `TikTok no longer accepts this connection (revoked or expired). Reconnect the account.${trace}`,
      );
    return new AppError(
      "PLATFORM_REJECTED",
      `TikTok rejected the sign-in: ${error}${desc ? ` (${desc.slice(0, 200)})` : ""}${trace}`,
    );
  }

  const api = schema.apiErrorEnvelope.safeParse(json);
  if (!api.success || api.data.error.code === "ok") return undefined;
  return mapApiErrorObject(status, api.data.error);
}

function assertNoApiError(data: unknown): void {
  const api = schema.apiErrorEnvelope.safeParse(data);
  if (api.success && api.data.error.code !== "ok") throw mapApiErrorObject(200, api.data.error);
}

function parse<T extends z.ZodType>(s: T, data: unknown, what: string): z.output<T> {
  assertNoApiError(data);
  const r = s.safeParse(data);
  if (!r.success)
    throw new AppError("PLATFORM_REJECTED", `Unexpected TikTok response for ${what}: got ${describeShape(data)}`, {
      cause: r.error,
    });
  return r.data;
}

export interface TiktokApiOptions {
  fetch?: typeof fetch;
}

export function createTiktokApi(opts: TiktokApiOptions = {}) {
  const base = { mapError: mapTiktokError, ...(opts.fetch ? { fetch: opts.fetch } : {}) };
  const bearer = (token: string) => ({ authorization: `Bearer ${token}` });
  const postJson = (path: string, token: string, body: object, query?: Record<string, string>) => {
    const qs = query ? `?${new URLSearchParams(query)}` : "";
    return httpJson(`${API}/${path}${qs}`, {
      ...base,
      method: "POST",
      body: JSON.stringify(body),
      headers: { ...bearer(token), "content-type": "application/json; charset=UTF-8" },
    });
  };
  const form = (params: Record<string, string>) =>
    httpJson(TOKEN, {
      ...base,
      method: "POST",
      body: new URLSearchParams(params),
      headers: { "content-type": "application/x-www-form-urlencoded" },
    });

  return {
    authorizeUrl(clientKey: string, redirectUri: string, state: string, scopes: string[]): string {
      const q = new URLSearchParams({
        client_key: clientKey,
        redirect_uri: redirectUri,
        response_type: "code",
        scope: scopes.join(","),
        state,
      });
      return `${AUTHORIZE}?${q}`;
    },

    async exchangeCode(clientKey: string, clientSecret: string, redirectUri: string, code: string) {
      const raw = await form({
        client_key: clientKey,
        client_secret: clientSecret,
        code,
        grant_type: "authorization_code",
        redirect_uri: redirectUri,
      });
      return parse(schema.tokenResponse, raw, "code exchange");
    },

    async refresh(clientKey: string, clientSecret: string, refreshToken: string) {
      const raw = await form({
        client_key: clientKey,
        client_secret: clientSecret,
        grant_type: "refresh_token",
        refresh_token: refreshToken,
      });
      return parse(schema.tokenResponse, raw, "token refresh");
    },

    async userInfo(token: string, fields: string) {
      const raw = await httpJson(`${API}/user/info/?${new URLSearchParams({ fields })}`, {
        ...base,
        headers: bearer(token),
      });
      return parse(schema.userInfoResponse, raw, "user info").data.user;
    },

    async videoList(token: string, fields: string, listOpts: { maxCount: number; cursor?: number }) {
      const body = {
        max_count: listOpts.maxCount,
        ...(listOpts.cursor !== undefined && { cursor: listOpts.cursor }),
      };
      return parse(schema.videoListResponse, await postJson("video/list/", token, body, { fields }), "video list").data;
    },

    async videoQuery(token: string, fields: string, videoIds: string[]) {
      const body = { filters: { video_ids: videoIds } };
      return parse(schema.videoQueryResponse, await postJson("video/query/", token, body, { fields }), "video query")
        .data.videos;
    },

    async creatorInfo(token: string) {
      return parse(
        schema.creatorInfoResponse,
        await postJson("post/publish/creator_info/query/", token, {}),
        "creator info",
      ).data;
    },

    async initDirectVideo(token: string, body: object) {
      return parse(
        schema.publishInitResponse,
        await postJson("post/publish/video/init/", token, body),
        "init direct video",
      ).data;
    },

    async initInboxVideo(token: string, body: object) {
      return parse(
        schema.publishInitResponse,
        await postJson("post/publish/inbox/video/init/", token, body),
        "init inbox video",
      ).data;
    },

    async initPhotoPost(token: string, body: object) {
      return parse(
        schema.photoInitResponse,
        await postJson("post/publish/content/init/", token, body),
        "init photo post",
      ).data;
    },

    /** Sends one video chunk. Never retried; no Authorization header (the upload_url carries the upload token). */
    async uploadChunk(uploadUrl: string, chunk: Blob, rangeHeader: string, contentType: string): Promise<void> {
      await httpRequest(uploadUrl, {
        ...base,
        method: "PUT",
        body: chunk,
        headers: {
          "content-type": contentType,
          "content-length": String(chunk.size),
          "content-range": rangeHeader,
        },
        timeoutMs: 10 * 60_000,
        maxBytes: 1024 * 1024,
      });
    },

    async publishStatus(token: string, publishId: string) {
      return parse(
        schema.publishStatusResponse,
        await postJson("post/publish/status/fetch/", token, { publish_id: publishId }),
        "publish status",
      ).data;
    },
  };
}
export type TiktokApi = ReturnType<typeof createTiktokApi>;
