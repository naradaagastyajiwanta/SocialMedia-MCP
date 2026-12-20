import type * as z from "zod";
import { AppError } from "../../core/errors.js";
import { httpJson, httpRequest } from "../../core/http-client.js";
import { describeShape } from "../../core/shape.js";
import * as schema from "./schemas.js";

const AUTHORIZE = "https://www.linkedin.com/oauth/v2/authorization";
const TOKEN = "https://www.linkedin.com/oauth/v2/accessToken";
const V2_API = "https://api.linkedin.com/v2";
const REST_API = "https://api.linkedin.com/rest";
export const LINKEDIN_VERSION = "202611";

export function mapLinkedinError(status: number, body: string): AppError | undefined {
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    return undefined;
  }
  const oauth = schema.oauthError.safeParse(json);
  if (oauth.success) {
    if (oauth.data.error === "invalid_grant" || oauth.data.error === "invalid_token") {
      return new AppError("AUTH_EXPIRED", "LinkedIn no longer accepts this connection. Reconnect the account.");
    }
    return new AppError(
      "PLATFORM_REJECTED",
      `LinkedIn rejected the sign-in: ${oauth.data.error}${oauth.data.error_description ? ` (${oauth.data.error_description.slice(0, 200)})` : ""}`,
    );
  }
  const api = schema.apiError.safeParse(json);
  const text = (api.success ? api.data.message : undefined)?.slice(0, 300) ?? "no details";
  if (status === 401)
    return new AppError("AUTH_EXPIRED", `LinkedIn token invalid or expired, reconnect the account (${text})`);
  if (status === 429) return new AppError("RATE_LIMITED", `LinkedIn rate limit reached (${text})`);
  if (status === 403)
    return new AppError(
      "PLATFORM_REJECTED",
      `LinkedIn denied permission; the app may lack "Share on LinkedIn" / w_member_social (${text})`,
    );
  return new AppError("PLATFORM_REJECTED", `LinkedIn rejected the request: ${text}`);
}

function parse<T extends z.ZodType>(s: T, data: unknown, what: string): z.output<T> {
  const r = s.safeParse(data);
  if (!r.success)
    throw new AppError("PLATFORM_REJECTED", `Unexpected LinkedIn response for ${what}: got ${describeShape(data)}`, {
      cause: r.error,
    });
  return r.data;
}

export interface LinkedinApiOptions {
  fetch?: typeof fetch;
}

export function createLinkedinApi(opts: LinkedinApiOptions = {}) {
  const base = { mapError: mapLinkedinError, ...(opts.fetch ? { fetch: opts.fetch } : {}) };
  const restHeaders = (token: string) => ({
    authorization: `Bearer ${token}`,
    "x-restli-protocol-version": "2.0.0",
    "linkedin-version": LINKEDIN_VERSION,
  });
  const tokenCall = (params: Record<string, string>) =>
    httpJson(TOKEN, {
      ...base,
      method: "POST",
      body: new URLSearchParams(params),
      headers: { "content-type": "application/x-www-form-urlencoded" },
    });

  return {
    authorizeUrl(clientId: string, redirectUri: string, state: string, scopes: string[]): string {
      // LinkedIn documents %20 between scopes, so encode by hand instead of using form encoding ("+").
      const q = [
        ["response_type", "code"],
        ["client_id", clientId],
        ["redirect_uri", redirectUri],
        ["state", state],
        ["scope", scopes.join(" ")],
      ]
        .map(([k, v]) => `${k}=${encodeURIComponent(v as string)}`)
        .join("&");
      return `${AUTHORIZE}?${q}`;
    },

    async exchangeCode(clientId: string, clientSecret: string, redirectUri: string, code: string) {
      const raw = await tokenCall({
        grant_type: "authorization_code",
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
      });
      return parse(schema.tokenResponse, raw, "code exchange");
    },

    async refresh(clientId: string, clientSecret: string, refreshToken: string) {
      const raw = await tokenCall({
        grant_type: "refresh_token",
        refresh_token: refreshToken,
        client_id: clientId,
        client_secret: clientSecret,
      });
      return parse(schema.tokenResponse, raw, "token refresh");
    },

    async userinfo(token: string) {
      return parse(
        schema.userinfo,
        await httpJson(`${V2_API}/userinfo`, { ...base, headers: { authorization: `Bearer ${token}` } }),
        "userinfo",
      );
    },

    async initializeImageUpload(token: string, ownerUrn: string) {
      const raw = await httpJson(`${REST_API}/images?action=initializeUpload`, {
        ...base,
        method: "POST",
        body: JSON.stringify({ initializeUploadRequest: { owner: ownerUrn } }),
        headers: { ...restHeaders(token), "content-type": "application/json" },
      });
      return parse(schema.initializeImageUpload, raw, "initialize image upload").value;
    },

    async initializeDocumentUpload(token: string, ownerUrn: string) {
      const raw = await httpJson(`${REST_API}/documents?action=initializeUpload`, {
        ...base,
        method: "POST",
        body: JSON.stringify({ initializeUploadRequest: { owner: ownerUrn } }),
        headers: { ...restHeaders(token), "content-type": "application/json" },
      });
      return parse(schema.initializeDocumentUpload, raw, "initialize document upload").value;
    },

    async initializeVideoUpload(token: string, ownerUrn: string, fileSizeBytes: number) {
      const raw = await httpJson(`${REST_API}/videos?action=initializeUpload`, {
        ...base,
        method: "POST",
        body: JSON.stringify({
          initializeUploadRequest: {
            owner: ownerUrn,
            fileSizeBytes,
            uploadCaptions: false,
            uploadThumbnail: false,
          },
        }),
        headers: { ...restHeaders(token), "content-type": "application/json" },
      });
      return parse(schema.initializeVideoUpload, raw, "initialize video upload").value;
    },

    async finalizeVideoUpload(token: string, videoUrn: string, uploadToken: string, uploadedPartIds: string[]) {
      await httpRequest(`${REST_API}/videos?action=finalizeUpload`, {
        ...base,
        method: "POST",
        body: JSON.stringify({
          finalizeUploadRequest: {
            video: videoUrn,
            uploadToken,
            uploadedPartIds,
          },
        }),
        headers: { ...restHeaders(token), "content-type": "application/json" },
      });
    },

    /** Uploads a binary file or chunk and returns its ETag header (used by finalizeUpload for videos). */
    async uploadBinary(
      token: string,
      uploadUrl: string,
      blob: Blob,
      extra: { contentType?: string; headers?: Record<string, string>; timeoutMs?: number } = {},
    ): Promise<string | undefined> {
      const res = await httpRequest(uploadUrl, {
        ...base,
        method: "PUT",
        body: blob,
        headers: {
          ...extra.headers,
          ...(extra.contentType && { "content-type": extra.contentType }),
          authorization: `Bearer ${token}`,
        },
        timeoutMs: extra.timeoutMs ?? 120_000,
      });
      return res.headers.get("etag") ?? undefined;
    },

    async videoStatus(token: string, videoUrn: string): Promise<string> {
      const raw = await httpJson(`${REST_API}/videos/${encodeURIComponent(videoUrn)}`, {
        ...base,
        headers: restHeaders(token),
      });
      return parse(schema.videoStatus, raw, "video status").status;
    },

    /** Deletes a post via /rest/posts. LinkedIn answers 204 with no body. */
    async deletePost(token: string, urn: string): Promise<void> {
      await httpRequest(`${REST_API}/posts/${encodeURIComponent(urn)}`, {
        ...base,
        method: "DELETE",
        headers: restHeaders(token),
      });
    },

    /** Creates a post via /rest/posts. NEVER retried. Returns the post URN from the `x-restli-id` header. */
    async createPost(token: string, post: object): Promise<string> {
      const res = await httpRequest(`${REST_API}/posts`, {
        ...base,
        method: "POST",
        body: JSON.stringify(post),
        headers: { ...restHeaders(token), "content-type": "application/json" },
      });
      const id = res.headers.get("x-restli-id");
      if (!id)
        throw new AppError(
          "PLATFORM_REJECTED",
          "LinkedIn accepted the post but returned no id; check your profile before retrying",
        );
      return id;
    },
  };
}
export type LinkedinApi = ReturnType<typeof createLinkedinApi>;
