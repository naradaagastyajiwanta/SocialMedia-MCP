import type * as z from "zod";
import { AppError } from "../../core/errors.js";
import { httpJson } from "../../core/http-client.js";
import { describeShape } from "../../core/shape.js";
import * as schema from "./schemas.js";

export const API_VERSION = "v27.0";
const GRAPH = `https://graph.facebook.com/${API_VERSION}`;
const GRAPH_VIDEO = `https://graph-video.facebook.com/${API_VERSION}`;
const OAUTH_DIALOG = `https://www.facebook.com/${API_VERSION}/dialog/oauth`;
const VIDEO_TIMEOUT_MS = 120_000;

/** Meta error codes: 102/190 = invalid/expired token; 4, 17, 32, 613 = rate limits. */
const AUTH_CODES = new Set([102, 190]);
const RATE_CODES = new Set([4, 17, 32, 613]);

export function mapFacebookError(status: number, body: string): AppError | undefined {
  let parsed: ReturnType<typeof schema.metaError.safeParse>;
  try {
    parsed = schema.metaError.safeParse(JSON.parse(body));
  } catch {
    return undefined;
  }
  if (!parsed.success) return undefined;
  const { code, error_user_msg, message } = parsed.data.error;
  const text = (error_user_msg ?? message ?? "no details").slice(0, 300);
  if (code !== undefined && AUTH_CODES.has(code))
    return new AppError("AUTH_EXPIRED", `Facebook token invalid or expired, reconnect the account (${text})`);
  if (status === 429 || (code !== undefined && RATE_CODES.has(code)))
    return new AppError("RATE_LIMITED", `Facebook rate limit reached (${text})`);
  if (status >= 500 && code === undefined) return undefined;
  return new AppError("PLATFORM_REJECTED", `Facebook rejected the request: ${text}`);
}

export interface FacebookApiOptions {
  fetch?: typeof fetch;
}

function parse<T extends z.ZodType>(s: T, data: unknown, what: string): z.output<T> {
  const r = s.safeParse(data);
  if (!r.success)
    throw new AppError("PLATFORM_REJECTED", `Unexpected Facebook response for ${what}: got ${describeShape(data)}`, {
      cause: r.error,
    });
  return r.data;
}

/** Thin, typed wrapper over the Facebook Graph API endpoints we use. No business logic. */
export function createFacebookApi(opts: FacebookApiOptions = {}) {
  const base = { mapError: mapFacebookError, ...(opts.fetch ? { fetch: opts.fetch } : {}) };
  const get = (url: string, params: Record<string, string>) =>
    httpJson(`${url}?${new URLSearchParams(params)}`, { ...base });
  const post = (url: string, params: Record<string, string>, timeoutMs?: number) =>
    httpJson(url, {
      ...base,
      method: "POST",
      body: new URLSearchParams(params),
      headers: { "content-type": "application/x-www-form-urlencoded" },
      ...(timeoutMs !== undefined && { timeoutMs }),
    });

  return {
    authorizeUrl(appId: string, redirectUri: string, state: string, scopes: string[]): string {
      const q = new URLSearchParams({
        client_id: appId,
        redirect_uri: redirectUri,
        response_type: "code",
        scope: scopes.join(","),
        state,
        auth_type: "rerequest",
      });
      return `${OAUTH_DIALOG}?${q}`;
    },

    async exchangeCode(appId: string, appSecret: string, redirectUri: string, code: string) {
      const raw = await get(`${GRAPH}/oauth/access_token`, {
        client_id: appId,
        client_secret: appSecret,
        redirect_uri: redirectUri,
        code,
      });
      return parse(schema.oauthToken, raw, "code exchange");
    },

    async toLongLivedUserToken(appId: string, appSecret: string, shortToken: string) {
      const raw = await get(`${GRAPH}/oauth/access_token`, {
        grant_type: "fb_exchange_token",
        client_id: appId,
        client_secret: appSecret,
        fb_exchange_token: shortToken,
      });
      return parse(schema.oauthToken, raw, "long-lived user token");
    },

    async listManagedPages(userToken: string) {
      const raw = await get(`${GRAPH}/me/accounts`, {
        fields: "id,name,username,access_token,category",
        access_token: userToken,
      });
      return parse(schema.accountsList, raw, "managed pages");
    },

    async pageProfile(token: string, pageId: string) {
      const raw = await get(`${GRAPH}/${pageId}`, {
        fields: "id,name,username,category,followers_count,fan_count",
        access_token: token,
      });
      return parse(schema.pageProfile, raw, "page profile");
    },

    async listPosts(token: string, pageId: string, limit: number, after?: string) {
      const fields =
        "id,message,created_time,permalink_url,attachments{media_type},likes.summary(true).limit(0),comments.summary(true).limit(0)";
      const raw = await get(`${GRAPH}/${pageId}/posts`, {
        fields,
        limit: String(limit),
        access_token: token,
        ...(after && { after }),
      });
      return parse(schema.postList, raw, "post list");
    },

    async pageInsights(token: string, pageId: string, metrics: string[], since: number, until: number) {
      const raw = await get(`${GRAPH}/${pageId}/insights`, {
        metric: metrics.join(","),
        period: "day",
        since: String(since),
        until: String(until),
        access_token: token,
      });
      return parse(schema.insights, raw, "page insights");
    },

    async postInsights(token: string, postId: string, metrics: string[]) {
      const raw = await get(`${GRAPH}/${postId}/insights`, {
        metric: metrics.join(","),
        period: "lifetime",
        access_token: token,
      });
      return parse(schema.insights, raw, "insights");
    },

    async videoInsights(token: string, videoId: string, metrics: string[]) {
      const raw = await get(`${GRAPH}/${videoId}/video_insights`, {
        metric: metrics.join(","),
        access_token: token,
      });
      return parse(schema.insights, raw, "video insights");
    },

    async listComments(token: string, postId: string, limit: number, after?: string) {
      const raw = await get(`${GRAPH}/${postId}/comments`, {
        fields: "id,message,created_time,from{name}",
        limit: String(limit),
        access_token: token,
        ...(after && { after }),
      });
      return parse(schema.comments, raw, "comments");
    },

    /** Hides or unhides a comment on a Page post. */
    async hideComment(token: string, commentId: string, hide: boolean) {
      return parse(
        schema.successOnly,
        await post(`${GRAPH}/${commentId}`, { is_hidden: String(hide), access_token: token }),
        "hide comment",
      );
    },

    /** Posts a comment on a Page post or replies to an existing comment. NEVER retried. */
    async postComment(token: string, objectId: string, message: string) {
      return parse(
        schema.idOnly,
        await post(`${GRAPH}/${objectId}/comments`, { message, access_token: token }),
        "comment",
      );
    },

    async permalink(token: string, objectId: string) {
      const raw = await get(`${GRAPH}/${objectId}`, { fields: "permalink_url", access_token: token });
      return parse(schema.permalink, raw, "permalink");
    },

    /** Publishes a feed post. NEVER retried: a second call could create a duplicate post. */
    async publishFeed(token: string, pageId: string, params: Record<string, string>) {
      return parse(schema.idOnly, await post(`${GRAPH}/${pageId}/feed`, { ...params, access_token: token }), "feed");
    },

    /** Uploads a photo (published=true or published=false for multi-photo). NEVER retried. */
    async uploadPhoto(token: string, pageId: string, params: Record<string, string>) {
      return parse(
        schema.photoPublish,
        await post(`${GRAPH}/${pageId}/photos`, { ...params, access_token: token }),
        "photo",
      );
    },

    /** Uploads and publishes a feed video via URL. NEVER retried. */
    async publishVideo(token: string, pageId: string, params: Record<string, string>) {
      return parse(
        schema.idOnly,
        await post(`${GRAPH_VIDEO}/${pageId}/videos`, { ...params, access_token: token }, VIDEO_TIMEOUT_MS),
        "video",
      );
    },

    async startReel(token: string, pageId: string) {
      return parse(
        schema.reelStart,
        await post(`${GRAPH}/${pageId}/video_reels`, { upload_phase: "start", access_token: token }),
        "reel start",
      );
    },

    async uploadReelUrl(token: string, uploadUrl: string, fileUrl: string) {
      await httpJson(uploadUrl, {
        ...base,
        method: "POST",
        timeoutMs: VIDEO_TIMEOUT_MS,
        headers: { authorization: `OAuth ${token}`, file_url: fileUrl },
      });
    },

    async reelStatus(token: string, videoId: string) {
      const raw = await get(`${GRAPH}/${videoId}`, { fields: "status", access_token: token });
      return parse(schema.reelStatus, raw, "reel status");
    },

    /** Publishes a Reel. NEVER retried: a second call could publish a duplicate Reel. */
    async finishReel(token: string, pageId: string, params: Record<string, string>) {
      return parse(
        schema.successOnly,
        await post(`${GRAPH}/${pageId}/video_reels`, {
          ...params,
          upload_phase: "finish",
          access_token: token,
        }),
        "reel finish",
      );
    },

    async deleteObject(token: string, objectId: string) {
      const raw = await httpJson(`${GRAPH}/${objectId}?${new URLSearchParams({ access_token: token })}`, {
        ...base,
        method: "DELETE",
      });
      return parse(schema.successOnly, raw, "delete");
    },
  };
}
export type FacebookApi = ReturnType<typeof createFacebookApi>;
