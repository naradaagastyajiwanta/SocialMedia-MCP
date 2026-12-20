import type * as z from "zod";
import { AppError } from "../../core/errors.js";
import { httpJson, httpRequest } from "../../core/http-client.js";
import { describeShape } from "../../core/shape.js";
import * as schema from "./schemas.js";

const AUTHORIZE = "https://www.linkedin.com/oauth/v2/authorization";
const TOKEN = "https://www.linkedin.com/oauth/v2/accessToken";
const API = "https://api.linkedin.com/v2";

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
  const restli = (token: string) => ({ authorization: `Bearer ${token}`, "x-restli-protocol-version": "2.0.0" });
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
      return parse(schema.userinfo, await httpJson(`${API}/userinfo`, { ...base, headers: restli(token) }), "userinfo");
    },

    async registerUpload(token: string, ownerUrn: string, kind: "image" | "video") {
      const body = {
        registerUploadRequest: {
          recipes: [`urn:li:digitalmediaRecipe:feedshare-${kind}`],
          owner: ownerUrn,
          serviceRelationships: [{ relationshipType: "OWNER", identifier: "urn:li:userGeneratedContent" }],
        },
      };
      const raw = await httpJson(`${API}/assets?action=registerUpload`, {
        ...base,
        method: "POST",
        body: JSON.stringify(body),
        headers: { ...restli(token), "content-type": "application/json" },
      });
      const { value } = parse(schema.registerUpload, raw, "register upload");
      const mechanism = value.uploadMechanism["com.linkedin.digitalmedia.uploading.MediaUploadHttpRequest"];
      return { asset: value.asset, uploadUrl: mechanism.uploadUrl, uploadHeaders: mechanism.headers ?? {} };
    },

    /** Single-request upload (LinkedIn allows this below 200 MB). Headers from registerUpload are passed through. */
    async uploadBinary(
      token: string,
      uploadUrl: string,
      blob: Blob,
      extra: { headers?: Record<string, string>; timeoutMs?: number } = {},
    ) {
      await httpRequest(uploadUrl, {
        ...base,
        method: "PUT",
        body: blob,
        headers: { ...extra.headers, authorization: `Bearer ${token}` },
        timeoutMs: extra.timeoutMs ?? 120_000,
      });
    },

    /** Processing status of an uploaded asset: the recipe statuses ("AVAILABLE", "PROCESSING", "CLIENT_ERROR", ...). */
    async assetStatuses(token: string, assetUrn: string): Promise<string[]> {
      const id = assetUrn.replace(/^urn:li:digitalmediaAsset:/, "");
      if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new AppError("INVALID_INPUT", "Unexpected LinkedIn asset id");
      const raw = await httpJson(`${API}/assets/${id}`, { ...base, headers: restli(token) });
      return parse(schema.assetStatus, raw, "asset status").recipes.map((r) => r.status);
    },

    /** Deletes a post. LinkedIn answers 204 with no body. */
    async deletePost(token: string, urn: string): Promise<void> {
      await httpRequest(`${API}/ugcPosts/${encodeURIComponent(urn)}`, {
        ...base,
        method: "DELETE",
        headers: restli(token),
      });
    },

    /** Makes the post public. NEVER retried. Returns the post URN from the `x-restli-id` header. */
    async createPost(token: string, post: object): Promise<string> {
      const res = await httpRequest(`${API}/ugcPosts`, {
        ...base,
        method: "POST",
        body: JSON.stringify(post),
        headers: { ...restli(token), "content-type": "application/json" },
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
