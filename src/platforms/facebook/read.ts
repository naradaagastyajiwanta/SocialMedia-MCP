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
export const PAGE_INSIGHT_METRICS = ["page_media_view", "page_post_engagements", "page_follows"];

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

function sumPageInsights(data: Awaited<ReturnType<FacebookApi["pageInsights"]>>["data"]): Insight[] {
  const out: Insight[] = [];
  for (const item of data) {
    const nums = (item.values ?? []).map((v) => v.value).filter((v): v is number => typeof v === "number");
    if (nums.length > 0) out.push({ name: item.name, value: nums.reduce((a, b) => a + b, 0) });
  }
  return out;
}

export function createFacebookReader(api: FacebookApi): PlatformReader {
  const listPostsPage: NonNullable<PlatformReader["listPostsPage"]> = async (
    { account, accessToken },
    { limit, cursor },
  ) => {
    if (!account.externalId) throw new AppError("INVALID_INPUT", "Facebook Page account has no id; reconnect it");
    const res = await api.listPosts(accessToken, account.externalId, limit, cursor);
    return {
      items: res.data.map((p) => ({
        id: p.id,
        mediaType: p.attachments?.data[0]?.media_type ?? "status",
        ...(p.message !== undefined && { caption: p.message }),
        ...(p.permalink_url !== undefined && { permalink: p.permalink_url }),
        ...(p.created_time !== undefined && { postedAt: p.created_time }),
        ...(p.likes?.summary?.total_count !== undefined && { likes: p.likes.summary.total_count }),
        ...(p.comments?.summary?.total_count !== undefined && { comments: p.comments.summary.total_count }),
      })),
      ...(res.paging?.next && res.paging.cursors?.after && { nextCursor: res.paging.cursors.after }),
    };
  };

  const listCommentsPage: NonNullable<PlatformReader["listCommentsPage"]> = async (
    { accessToken },
    postId,
    { limit, cursor },
  ) => {
    const res = await api.listComments(accessToken, postId, limit, cursor);
    return {
      items: res.data.map((c) => ({
        id: c.id,
        text: c.message,
        ...(c.from?.name !== undefined && { username: c.from.name }),
        ...(c.created_time !== undefined && { timestamp: c.created_time }),
      })),
      ...(res.paging?.next && res.paging.cursors?.after && { nextCursor: res.paging.cursors.after }),
    };
  };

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

    listPosts: async (ctx, opts) => (await listPostsPage(ctx, opts)).items,
    listPostsPage,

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

    async getAccountInsights({ account, accessToken }, { days }) {
      if (!account.externalId) throw new AppError("INVALID_INPUT", "Facebook Page account has no id; reconnect it");
      const until = Math.floor(Date.now() / 1000);
      const since = until - Math.max(1, days) * 86_400;
      try {
        return sumPageInsights(
          (await api.pageInsights(accessToken, account.externalId, PAGE_INSIGHT_METRICS, since, until)).data,
        );
      } catch (e) {
        if (!(e instanceof AppError) || e.code !== "PLATFORM_REJECTED") throw e;
        const found: Insight[] = [];
        for (const metric of PAGE_INSIGHT_METRICS) {
          try {
            found.push(
              ...sumPageInsights(
                (await api.pageInsights(accessToken, account.externalId, [metric], since, until)).data,
              ),
            );
          } catch (inner) {
            if (!(inner instanceof AppError) || inner.code !== "PLATFORM_REJECTED") throw inner;
          }
        }
        if (found.length === 0) throw e;
        return found;
      }
    },

    listComments: async (ctx, postId, opts) => (await listCommentsPage(ctx, postId, opts)).items,
    listCommentsPage,
  };
}
