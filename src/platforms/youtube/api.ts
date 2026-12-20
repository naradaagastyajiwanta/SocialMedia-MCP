import type * as z from "zod";
import { AppError } from "../../core/errors.js";
import { httpJson, httpRequest } from "../../core/http-client.js";
import { describeShape } from "../../core/shape.js";
import * as schema from "./schemas.js";

const AUTHORIZE = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN = "https://oauth2.googleapis.com/token";
const API = "https://www.googleapis.com/youtube/v3";
const UPLOAD = "https://www.googleapis.com/upload/youtube/v3/videos";

const QUOTA_REASONS = new Set(["quotaExceeded", "dailyLimitExceeded", "rateLimitExceeded", "userRateLimitExceeded"]);

export function mapGoogleError(status: number, body: string): AppError | undefined {
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    return undefined;
  }
  const oauth = schema.oauthError.safeParse(json);
  if (oauth.success) {
    const { error, error_description: desc } = oauth.data;
    if (error === "invalid_grant")
      return new AppError(
        "AUTH_EXPIRED",
        "Google no longer accepts this connection (revoked or expired). Reconnect the account.",
      );
    return new AppError(
      "PLATFORM_REJECTED",
      `Google rejected the sign-in: ${error}${desc ? ` (${desc.slice(0, 200)})` : ""}`,
    );
  }
  const api = schema.apiError.safeParse(json);
  if (!api.success) return undefined;
  const reason = api.data.error.errors?.[0]?.reason ?? "";
  const text = (api.data.error.message ?? "no details").slice(0, 300);
  if (status === 401)
    return new AppError("AUTH_EXPIRED", `YouTube token invalid or expired, reconnect the account (${text})`);
  if (QUOTA_REASONS.has(reason))
    return new AppError("RATE_LIMITED", `YouTube quota exhausted; it resets at midnight Pacific Time (${reason})`);
  if (reason === "insufficientPermissions")
    return new AppError("PLATFORM_REJECTED", `YouTube access is missing a permission; reconnect the account (${text})`);
  return new AppError("PLATFORM_REJECTED", `YouTube rejected the request${reason ? ` [${reason}]` : ""}: ${text}`);
}

function parse<T extends z.ZodType>(s: T, data: unknown, what: string): z.output<T> {
  const r = s.safeParse(data);
  if (!r.success)
    throw new AppError("PLATFORM_REJECTED", `Unexpected YouTube response for ${what}: got ${describeShape(data)}`, {
      cause: r.error,
    });
  return r.data;
}

export interface YoutubeApiOptions {
  fetch?: typeof fetch;
}

export function createYoutubeApi(opts: YoutubeApiOptions = {}) {
  const base = { mapError: mapGoogleError, ...(opts.fetch ? { fetch: opts.fetch } : {}) };
  const bearer = (token: string) => ({ authorization: `Bearer ${token}` });
  const get = (path: string, token: string, params: Record<string, string>) =>
    httpJson(`${API}/${path}?${new URLSearchParams(params)}`, { ...base, headers: bearer(token) });
  const form = (params: Record<string, string>) =>
    httpJson(TOKEN, {
      ...base,
      method: "POST",
      body: new URLSearchParams(params),
      headers: { "content-type": "application/x-www-form-urlencoded" },
    });

  return {
    authorizeUrl(
      clientId: string,
      redirectUri: string,
      state: string,
      scopes: string[],
      codeChallenge?: string,
    ): string {
      // access_type=offline + prompt=consent make Google return a refresh token every time.
      const q = new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirectUri,
        response_type: "code",
        scope: scopes.join(" "),
        state,
        access_type: "offline",
        prompt: "consent",
        include_granted_scopes: "true",
        ...(codeChallenge && { code_challenge: codeChallenge, code_challenge_method: "S256" }),
      });
      // Google expects %20 between scopes; URLSearchParams would write "+".
      return `${AUTHORIZE}?${q.toString().replaceAll("+", "%20")}`;
    },

    async exchangeCode(
      clientId: string,
      clientSecret: string,
      redirectUri: string,
      code: string,
      codeVerifier?: string,
    ) {
      const raw = await form({
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
        grant_type: "authorization_code",
        code,
        ...(codeVerifier && { code_verifier: codeVerifier }),
      });
      return parse(schema.tokenResponse, raw, "code exchange");
    },

    async refresh(clientId: string, clientSecret: string, refreshToken: string) {
      const raw = await form({
        client_id: clientId,
        client_secret: clientSecret,
        grant_type: "refresh_token",
        refresh_token: refreshToken,
      });
      return parse(schema.tokenResponse, raw, "token refresh");
    },

    async myChannel(token: string, part: string) {
      return parse(schema.channelList, await get("channels", token, { part, mine: "true" }), "channel");
    },

    async playlistItems(token: string, playlistId: string, limit: number) {
      return parse(
        schema.playlistItems,
        await get("playlistItems", token, { part: "contentDetails", playlistId, maxResults: String(limit) }),
        "uploads",
      );
    },

    async videos(token: string, ids: string[], part: string) {
      return parse(schema.videoList, await get("videos", token, { part, id: ids.join(",") }), "videos");
    },

    async commentThreads(token: string, videoId: string, limit: number) {
      const params = { part: "snippet", videoId, maxResults: String(limit), textFormat: "plainText" };
      return parse(schema.commentThreads, await get("commentThreads", token, params), "comments");
    },

    /** Posts a top-level comment on a video (50 quota units). NEVER retried. */
    async insertCommentThread(token: string, videoId: string, textOriginal: string) {
      const raw = await httpJson(`${API}/commentThreads?part=snippet`, {
        ...base,
        method: "POST",
        body: JSON.stringify({ snippet: { videoId, topLevelComment: { snippet: { textOriginal } } } }),
        headers: { ...bearer(token), "content-type": "application/json; charset=UTF-8" },
      });
      return parse(schema.createdCommentThread, raw, "create comment");
    },

    /** Replies to an existing comment (50 quota units). NEVER retried. */
    async insertCommentReply(token: string, parentId: string, textOriginal: string) {
      const raw = await httpJson(`${API}/comments?part=snippet`, {
        ...base,
        method: "POST",
        body: JSON.stringify({ snippet: { parentId, textOriginal } }),
        headers: { ...bearer(token), "content-type": "application/json; charset=UTF-8" },
      });
      return parse(schema.createdComment, raw, "reply comment");
    },

    /** Deletes a video (50 quota units). Answers 204. */
    async deleteVideo(token: string, id: string): Promise<void> {
      await httpRequest(`${API}/videos?${new URLSearchParams({ id })}`, {
        ...base,
        method: "DELETE",
        headers: bearer(token),
      });
    },

    /** Step 1 of a resumable upload: sends the metadata and returns the session URL. Creates no video yet. */
    async startUpload(token: string, metadata: object, size: number, contentType: string): Promise<string> {
      const res = await httpRequest(`${UPLOAD}?uploadType=resumable&part=snippet,status`, {
        ...base,
        method: "POST",
        body: JSON.stringify(metadata),
        headers: {
          ...bearer(token),
          "content-type": "application/json; charset=UTF-8",
          "x-upload-content-length": String(size),
          "x-upload-content-type": contentType,
        },
      });
      const location = res.headers.get("location");
      if (!location?.startsWith("https://"))
        throw new AppError("PLATFORM_REJECTED", "YouTube did not return an upload session URL");
      return location;
    },

    /** Step 2: sends the bytes. The video exists only after this succeeds. Never retried: a repeat could create a second video. */
    async sendVideo(token: string, uploadUrl: string, blob: Blob, contentType: string) {
      const raw = await httpJson(uploadUrl, {
        ...base,
        method: "PUT",
        body: blob,
        headers: { ...bearer(token), "content-type": contentType },
        timeoutMs: 30 * 60_000,
        maxBytes: 1024 * 1024,
      });
      return parse(schema.uploadedVideo, raw, "upload");
    },
  };
}
export type YoutubeApi = ReturnType<typeof createYoutubeApi>;
