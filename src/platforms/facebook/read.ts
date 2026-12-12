import { AppError } from "../../core/errors.js";
import type { Insight } from "../../domain/types.js";
import type { PlatformReader } from "../types.js";
import type { FacebookApi } from "./api.js";

/** Post insights available on v27.0 (post_impressions* deprecated in 2026 in favour of post_media_view*). */
export const INSIGHT_METRICS = [
  "post_media_view",
  "post_total_media_view_unique",
  "post_clicks",
  "post_reactions_by_type_total",
];

function flattenInsights(data: Awaited<ReturnType<FacebookApi["postInsights"]>>["data"]): Insight[] {
  const out: Insight[] = [];
  for (const item of data) {
    const val = item.values?.[0]?.value;
    if (val === undefined) continue;
    if (typeof val === "number") {
      out.push({ name: item.name, value: val });
    } else {
      for (const [key, num] of Object.entries(val)) {
        out.push({ name: `${item.name}.${key}`, value: num });
      }
    }
  }
  return out;
}

export function createFacebookReader(api: FacebookApi): PlatformReader {
  return {
    async getProfile({ account, accessToken }) {
      if (!account.externalId) throw new AppError("INVALID_INPUT", "Facebook Page account has no id; reconnect it");
      const p = await api.pageProfile(accessToken, account.externalId);
      const followers = p.followers_count ?? p.fan_count;
      return {
        handle: p.username ? `@${p.username}` : p.name,
        name: p.name,
        ...(p.category !== undefined && { accountType: p.category }),
        ...(followers !== undefined && { followers }),
      };
    },

    async listPosts({ account, accessToken }, { limit }) {
      if (!account.externalId) throw new AppError("INVALID_INPUT", "Facebook Page account has no id; reconnect it");
      const { data } = await api.listPosts(accessToken, account.externalId, limit);
      return data.map((p) => ({
        id: p.id,
        mediaType: p.attachments?.data[0]?.media_type ?? "status",
        ...(p.message !== undefined && { caption: p.message }),
        ...(p.permalink_url !== undefined && { permalink: p.permalink_url }),
        ...(p.created_time !== undefined && { postedAt: p.created_time }),
        ...(p.likes?.summary?.total_count !== undefined && { likes: p.likes.summary.total_count }),
        ...(p.comments?.summary?.total_count !== undefined && { comments: p.comments.summary.total_count }),
      }));
    },

    async getPostInsights({ accessToken }, postId) {
      try {
        return flattenInsights((await api.postInsights(accessToken, postId, INSIGHT_METRICS)).data);
      } catch (e) {
        // One unsupported metric (e.g. for text-only posts or small Pages) rejects the batch; retry one by one.
        if (!(e instanceof AppError) || e.code !== "PLATFORM_REJECTED") throw e;
        const found: Insight[] = [];
        for (const metric of INSIGHT_METRICS) {
          try {
            found.push(...flattenInsights((await api.postInsights(accessToken, postId, [metric])).data));
          } catch (inner) {
            if (!(inner instanceof AppError) || inner.code !== "PLATFORM_REJECTED") throw inner;
          }
        }
        if (found.length === 0) throw e;
        return found;
      }
    },

    async listComments({ accessToken }, postId, { limit }) {
      const { data } = await api.listComments(accessToken, postId, limit);
      return data.map((c) => ({
        id: c.id,
        text: c.message,
        ...(c.from?.name !== undefined && { username: c.from.name }),
        ...(c.created_time !== undefined && { timestamp: c.created_time }),
      }));
    },
  };
}
