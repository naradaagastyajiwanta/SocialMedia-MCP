import type * as z from "zod";
import { AppError } from "../../core/errors.js";
import { describeShape } from "../../core/shape.js";
import { httpJson } from "../../core/http-client.js";
import * as schema from "./schemas.js";

export const API_VERSION = "v27.0";
const GRAPH = `https://graph.instagram.com/${API_VERSION}`;
const OAUTH_AUTHORIZE = "https://www.instagram.com/oauth/authorize";
const OAUTH_TOKEN = "https://api.instagram.com/oauth/access_token";
const LONG_TOKEN = "https://graph.instagram.com/access_token";
const REFRESH_TOKEN = "https://graph.instagram.com/refresh_access_token";

/** Meta error codes: 190 = invalid/expired token; 4, 17, 32, 613 = rate limits. */
const AUTH_CODES = new Set([102, 190]);
const RATE_CODES = new Set([4, 17, 32, 613]);

export function mapMetaError(status: number, body: string): AppError | undefined {
  let parsed: ReturnType<typeof schema.metaError.safeParse>;
  try {
    parsed = schema.metaError.safeParse(JSON.parse(body));
  } catch {
    return undefined;
  }
  if (!parsed.success) return undefined;
  const { code, message } = parsed.data.error;
  const text = (message ?? "no details").slice(0, 300);
  if (code !== undefined && AUTH_CODES.has(code))
    return new AppError("AUTH_EXPIRED", `Instagram token invalid or expired, reconnect the account (${text})`);
  if (status === 429 || (code !== undefined && RATE_CODES.has(code)))
    return new AppError("RATE_LIMITED", `Instagram rate limit reached (${text})`);
  return new AppError("PLATFORM_REJECTED", `Instagram rejected the request: ${text}`);
}

export interface InstagramApiOptions {
  fetch?: typeof fetch;
}

function parse<T extends z.ZodType>(s: T, data: unknown, what: string): z.output<T> {
  const r = s.safeParse(data);
  if (!r.success)
    throw new AppError("PLATFORM_REJECTED", `Unexpected Instagram response for ${what}: got ${describeShape(data)}`, {
      cause: r.error,
    });
  return r.data;
}

/** Thin, typed wrapper over the endpoints we use. No business logic. */
export function createInstagramApi(opts: InstagramApiOptions = {}) {
  const base = { mapError: mapMetaError, ...(opts.fetch ? { fetch: opts.fetch } : {}) };
  const get = (url: string, params: Record<string, string>) =>
    httpJson(`${url}?${new URLSearchParams(params)}`, { ...base });
  const post = (url: string, params: Record<string, string>) =>
    httpJson(url, {
      ...base,
      method: "POST",
      body: new URLSearchParams(params),
      headers: { "content-type": "application/x-www-form-urlencoded" },
    });

  return {
    authorizeUrl(appId: string, redirectUri: string, state: string, scopes: string[]): string {
      const q = new URLSearchParams({
        client_id: appId,
        redirect_uri: redirectUri,
        response_type: "code",
        scope: scopes.join(","),
        state,
      });
      return `${OAUTH_AUTHORIZE}?${q}`;
    },

    async exchangeCode(appId: string, appSecret: string, redirectUri: string, code: string) {
      const raw = await post(OAUTH_TOKEN, {
        client_id: appId,
        client_secret: appSecret,
        grant_type: "authorization_code",
        redirect_uri: redirectUri,
        code,
      });
      return parse(schema.shortToken, raw, "code exchange");
    },

    async toLongLived(appSecret: string, shortToken: string) {
      const raw = await get(LONG_TOKEN, {
        grant_type: "ig_exchange_token",
        client_secret: appSecret,
        access_token: shortToken,
      });
      return parse(schema.longToken, raw, "long-lived token");
    },

    async refresh(token: string) {
      const raw = await get(REFRESH_TOKEN, { grant_type: "ig_refresh_token", access_token: token });
      return parse(schema.longToken, raw, "token refresh");
    },

    async me(token: string, fields = "user_id,username,name,account_type,followers_count,follows_count,media_count") {
      return parse(schema.profile, await get(`${GRAPH}/me`, { fields, access_token: token }), "profile");
    },

    async listMedia(token: string, limit: number, after?: string) {
      const fields = "id,caption,media_type,media_product_type,permalink,timestamp,like_count,comments_count";
      return parse(
        schema.mediaList,
        await get(`${GRAPH}/me/media`, {
          fields,
          limit: String(limit),
          access_token: token,
          ...(after && { after }),
        }),
        "media list",
      );
    },

    async accountInsights(token: string, igId: string, metrics: string[], since: number, until: number) {
      return parse(
        schema.insights,
        await get(`${GRAPH}/${igId}/insights`, {
          metric: metrics.join(","),
          period: "day",
          since: String(since),
          until: String(until),
          access_token: token,
        }),
        "account insights",
      );
    },

    async publishingLimit(token: string, igId: string) {
      return parse(
        schema.publishingLimit,
        await get(`${GRAPH}/${igId}/content_publishing_limit`, {
          fields: "quota_usage,config",
          access_token: token,
        }),
        "publishing limit",
      );
    },

    async mediaInsights(token: string, mediaId: string, metrics: string[]) {
      return parse(
        schema.insights,
        await get(`${GRAPH}/${mediaId}/insights`, { metric: metrics.join(","), access_token: token }),
        "insights",
      );
    },

    async listComments(token: string, mediaId: string, limit: number, after?: string) {
      const fields = "id,text,timestamp,username";
      return parse(
        schema.comments,
        await get(`${GRAPH}/${mediaId}/comments`, {
          fields,
          limit: String(limit),
          access_token: token,
          ...(after && { after }),
        }),
        "comments",
      );
    },

    /** Hides or unhides a comment. */
    async hideComment(token: string, commentId: string, hide: boolean) {
      return parse(
        schema.successOnly,
        await post(`${GRAPH}/${commentId}`, { hide: String(hide), access_token: token }),
        "hide comment",
      );
    },

    /** Permanently deletes a comment. */
    async deleteComment(token: string, commentId: string) {
      const raw = await httpJson(`${GRAPH}/${commentId}?${new URLSearchParams({ access_token: token })}`, {
        ...base,
        method: "DELETE",
      });
      return parse(schema.successOnly, raw, "delete comment");
    },

    /** Posts a top-level comment on a media object. NEVER retried to avoid duplicate comments. */
    async createComment(token: string, mediaId: string, message: string) {
      return parse(
        schema.idOnly,
        await post(`${GRAPH}/${mediaId}/comments`, { message, access_token: token }),
        "create comment",
      );
    },

    /** Replies to an existing comment. NEVER retried to avoid duplicate replies. */
    async replyComment(token: string, commentId: string, message: string) {
      return parse(
        schema.idOnly,
        await post(`${GRAPH}/${commentId}/replies`, { message, access_token: token }),
        "reply comment",
      );
    },

    async permalink(token: string, mediaId: string) {
      return parse(
        schema.permalink,
        await get(`${GRAPH}/${mediaId}`, { fields: "permalink", access_token: token }),
        "permalink",
      );
    },

    async containerStatus(token: string, containerId: string) {
      return parse(
        schema.containerStatus,
        await get(`${GRAPH}/${containerId}`, { fields: "status_code,status", access_token: token }),
        "container status",
      );
    },

    /** Creates a media container. The params decide the kind (image, reel, carousel item, carousel). */
    async createContainer(token: string, igId: string, params: Record<string, string>) {
      return parse(
        schema.idOnly,
        await post(`${GRAPH}/${igId}/media`, { ...params, access_token: token }),
        "create container",
      );
    },

    /** Makes the post public. NEVER retried: a second call could create a duplicate post. */
    async publishContainer(token: string, igId: string, containerId: string) {
      return parse(
        schema.idOnly,
        await post(`${GRAPH}/${igId}/media_publish`, { creation_id: containerId, access_token: token }),
        "publish",
      );
    },
  };
}
export type InstagramApi = ReturnType<typeof createInstagramApi>;
