import type * as z from "zod";
import { AppError } from "../../core/errors.js";
import { httpJson } from "../../core/http-client.js";
import { describeShape } from "../../core/shape.js";
import * as schema from "./schemas.js";

export const DEFAULT_SERVICE_URL = "https://bsky.social";
const PUBLIC_APPVIEW = "https://public.api.bsky.app";

export function mapBlueskyError(status: number, body: string): AppError | undefined {
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    return undefined;
  }
  const parsed = schema.atError.safeParse(json);
  const code = parsed.success ? parsed.data.error : undefined;
  const msg = (parsed.success ? parsed.data.message : undefined)?.slice(0, 300) ?? "no details";
  if (status === 401 || code === "ExpiredToken" || code === "AuthenticationRequired") {
    return new AppError("AUTH_EXPIRED", `Bluesky session invalid or expired; reconnect with connect_bluesky (${msg})`);
  }
  if (status === 429 || code === "RateLimitExceeded") {
    return new AppError("RATE_LIMITED", `Bluesky rate limit reached (${msg})`);
  }
  return new AppError("PLATFORM_REJECTED", `Bluesky rejected the request${code ? ` [${code}]` : ""}: ${msg}`);
}

function parse<T extends z.ZodType>(s: T, data: unknown, what: string): z.output<T> {
  const r = s.safeParse(data);
  if (!r.success) {
    throw new AppError("PLATFORM_REJECTED", `Unexpected Bluesky response for ${what}: got ${describeShape(data)}`, {
      cause: r.error,
    });
  }
  return r.data;
}

export interface BlueskyApiOptions {
  fetch?: typeof fetch;
}

export function createBlueskyApi(opts: BlueskyApiOptions = {}) {
  const base = { mapError: mapBlueskyError, ...(opts.fetch ? { fetch: opts.fetch } : {}) };
  const normalize = (serviceUrl?: string) => (serviceUrl || DEFAULT_SERVICE_URL).replace(/\/+$/, "");

  return {
    async createSession(identifier: string, password: string, serviceUrl?: string) {
      const raw = await httpJson(`${normalize(serviceUrl)}/xrpc/com.atproto.server.createSession`, {
        ...base,
        method: "POST",
        body: JSON.stringify({ identifier, password }),
        headers: { "content-type": "application/json" },
      });
      return parse(schema.session, raw, "createSession");
    },

    async refreshSession(refreshJwt: string, serviceUrl?: string) {
      const raw = await httpJson(`${normalize(serviceUrl)}/xrpc/com.atproto.server.refreshSession`, {
        ...base,
        method: "POST",
        headers: { authorization: `Bearer ${refreshJwt}` },
      });
      return parse(schema.session, raw, "refreshSession");
    },

    async uploadBlob(token: string, blob: Blob, contentType: string, serviceUrl?: string) {
      const raw = await httpJson(`${normalize(serviceUrl)}/xrpc/com.atproto.repo.uploadBlob`, {
        ...base,
        method: "POST",
        body: blob,
        headers: { authorization: `Bearer ${token}`, "content-type": contentType },
        timeoutMs: 60_000,
      });
      return parse(schema.blobRef, raw, "uploadBlob").blob;
    },

    /** Creates an app.bsky.feed.post record. NEVER retried to prevent duplicate posts. */
    async createRecord(token: string, repo: string, record: object, serviceUrl?: string) {
      const raw = await httpJson(`${normalize(serviceUrl)}/xrpc/com.atproto.repo.createRecord`, {
        ...base,
        method: "POST",
        body: JSON.stringify({ repo, collection: "app.bsky.feed.post", record }),
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      });
      return parse(schema.createRecord, raw, "createRecord");
    },

    async deleteRecord(token: string, repo: string, rkey: string, serviceUrl?: string): Promise<void> {
      await httpJson(`${normalize(serviceUrl)}/xrpc/com.atproto.repo.deleteRecord`, {
        ...base,
        method: "POST",
        body: JSON.stringify({ repo, collection: "app.bsky.feed.post", rkey }),
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      });
    },

    async getProfile(actor: string) {
      const qs = new URLSearchParams({ actor });
      return parse(
        schema.profile,
        await httpJson(`${PUBLIC_APPVIEW}/xrpc/app.bsky.actor.getProfile?${qs}`, { ...base }),
        "getProfile",
      );
    },

    async getAuthorFeed(actor: string, limit: number, cursor?: string) {
      const qs = new URLSearchParams({ actor, limit: String(limit), ...(cursor && { cursor }) });
      return parse(
        schema.authorFeed,
        await httpJson(`${PUBLIC_APPVIEW}/xrpc/app.bsky.feed.getAuthorFeed?${qs}`, { ...base }),
        "getAuthorFeed",
      );
    },

    async getPosts(uris: string[]) {
      const qs = new URLSearchParams();
      for (const uri of uris) qs.append("uris", uri);
      return parse(
        schema.postsList,
        await httpJson(`${PUBLIC_APPVIEW}/xrpc/app.bsky.feed.getPosts?${qs}`, { ...base }),
        "getPosts",
      );
    },

    async getPostThread(uri: string, depth = 6) {
      const qs = new URLSearchParams({ uri, depth: String(depth) });
      return parse(
        schema.postThread,
        await httpJson(`${PUBLIC_APPVIEW}/xrpc/app.bsky.feed.getPostThread?${qs}`, { ...base }),
        "getPostThread",
      );
    },
  };
}
export type BlueskyApi = ReturnType<typeof createBlueskyApi>;
