import type * as z from "zod";
import { AppError } from "../../core/errors.js";
import { httpJson } from "../../core/http-client.js";
import { describeShape } from "../../core/shape.js";
import * as schema from "./schemas.js";

const GRAPH = "https://graph.threads.net/v1.0";
const OAUTH_AUTHORIZE = "https://threads.net/oauth/authorize";
const OAUTH_TOKEN = "https://graph.threads.net/oauth/access_token";
const LONG_TOKEN = "https://graph.threads.net/access_token";
const REFRESH_TOKEN = "https://graph.threads.net/refresh_access_token";

const AUTH_CODES = new Set([102, 190]);
const RATE_CODES = new Set([4, 17, 32, 613]);

export function mapThreadsError(status: number, body: string): AppError | undefined {
  let parsed: ReturnType<typeof schema.metaError.safeParse>;
  try {
    parsed = schema.metaError.safeParse(JSON.parse(body));
  } catch {
    return undefined;
  }
  if (!parsed.success) return undefined;
  const { code, message } = parsed.data.error;
  const text = (message ?? "no details").slice(0, 300);
  if (code !== undefined && AUTH_CODES.has(code)) {
    return new AppError("AUTH_EXPIRED", `Threads token invalid or expired, reconnect the account (${text})`);
  }
  if (status === 429 || (code !== undefined && RATE_CODES.has(code))) {
    return new AppError("RATE_LIMITED", `Threads rate limit reached (${text})`);
  }
  return new AppError("PLATFORM_REJECTED", `Threads rejected the request: ${text}`);
}

function parse<T extends z.ZodType>(s: T, data: unknown, what: string): z.output<T> {
  const r = s.safeParse(data);
  if (!r.success) {
    throw new AppError("PLATFORM_REJECTED", `Unexpected Threads response for ${what}: got ${describeShape(data)}`, {
      cause: r.error,
    });
  }
  return r.data;
}

export interface ThreadsApiOptions {
  fetch?: typeof fetch;
}

export function createThreadsApi(opts: ThreadsApiOptions = {}) {
  const base = { mapError: mapThreadsError, ...(opts.fetch ? { fetch: opts.fetch } : {}) };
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
        grant_type: "th_exchange_token",
        client_secret: appSecret,
        access_token: shortToken,
      });
      return parse(schema.longToken, raw, "long-lived token");
    },

    async refresh(token: string) {
      const raw = await get(REFRESH_TOKEN, { grant_type: "th_refresh_token", access_token: token });
      return parse(schema.longToken, raw, "token refresh");
    },

    async me(token: string) {
      return parse(schema.profile, await get(`${GRAPH}/me`, { fields: "id,username,name", access_token: token }), "me");
    },

    async listThreads(token: string, userId: string, limit: number, after?: string) {
      return parse(
        schema.threadsList,
        await get(`${GRAPH}/${userId}/threads`, {
          fields: "id,text,media_type,permalink,timestamp",
          limit: String(limit),
          access_token: token,
          ...(after && { after }),
        }),
        "threads list",
      );
    },

    async mediaInsights(token: string, mediaId: string, metrics: string[]) {
      return parse(
        schema.insights,
        await get(`${GRAPH}/${mediaId}/insights`, { metric: metrics.join(","), access_token: token }),
        "media insights",
      );
    },

    async userInsights(token: string, userId: string, metrics: string[], since: number, until: number) {
      return parse(
        schema.insights,
        await get(`${GRAPH}/${userId}/threads_insights`, {
          metric: metrics.join(","),
          since: String(since),
          until: String(until),
          access_token: token,
        }),
        "user insights",
      );
    },

    async listReplies(token: string, mediaId: string, limit: number, after?: string) {
      return parse(
        schema.repliesList,
        await get(`${GRAPH}/${mediaId}/replies`, {
          fields: "id,text,username,timestamp",
          limit: String(limit),
          access_token: token,
          ...(after && { after }),
        }),
        "replies",
      );
    },

    async manageReply(token: string, replyId: string, hide: boolean) {
      return parse(
        schema.successOnly,
        await post(`${GRAPH}/${replyId}/manage_reply`, { hide: String(hide), access_token: token }),
        "manage reply",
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
        await get(`${GRAPH}/${containerId}`, { fields: "status,error_message", access_token: token }),
        "container status",
      );
    },

    async createContainer(token: string, userId: string, params: Record<string, string>) {
      return parse(
        schema.idOnly,
        await post(`${GRAPH}/${userId}/threads`, { ...params, access_token: token }),
        "create container",
      );
    },

    /** NEVER retried to prevent duplicate posts or replies. */
    async publishContainer(token: string, userId: string, creationId: string) {
      return parse(
        schema.idOnly,
        await post(`${GRAPH}/${userId}/threads_publish`, { creation_id: creationId, access_token: token }),
        "publish container",
      );
    },

    async deleteMedia(token: string, mediaId: string) {
      const raw = await httpJson(`${GRAPH}/${mediaId}?${new URLSearchParams({ access_token: token })}`, {
        ...base,
        method: "DELETE",
      });
      return parse(schema.successOnly, raw, "delete thread");
    },
  };
}
export type ThreadsApi = ReturnType<typeof createThreadsApi>;
