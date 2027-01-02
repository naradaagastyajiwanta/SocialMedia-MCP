import { AppError } from "../../core/errors.js";
import type { PlatformReader } from "../types.js";
import type { InstagramApi } from "./api.js";

/** Metrics requested per media kind. Insights availability differs by kind; failures surface as a readable error. */
const INSIGHT_METRICS = ["reach", "likes", "comments", "saved", "shares", "total_interactions"];
const VIDEO_EXTRA = ["views", "ig_reels_avg_watch_time", "ig_reels_video_view_total_time", "reels_skip_rate"];
const REELS_RETENTION_METRICS = ["ig_reels_avg_watch_time", "ig_reels_video_view_total_time", "reels_skip_rate"];
const ACCOUNT_METRICS = ["reach", "follower_count", "profile_views", "accounts_engaged"];

type IgInsightData = Awaited<ReturnType<InstagramApi["mediaInsights"]>>["data"];

async function fetchIgWithFallback(
  metrics: string[],
  fetchBatch: (m: string[]) => Promise<{ data: IgInsightData }>,
): Promise<IgInsightData> {
  try {
    return (await fetchBatch(metrics)).data;
  } catch (e) {
    // One unsupported metric rejects the whole request. GET is safe to repeat, so ask for each metric on its own.
    if (!(e instanceof AppError) || e.code !== "PLATFORM_REJECTED") throw e;
    const found: IgInsightData = [];
    for (const metric of metrics) {
      try {
        found.push(...(await fetchBatch([metric])).data);
      } catch (inner) {
        if (!(inner instanceof AppError) || inner.code !== "PLATFORM_REJECTED") throw inner;
      }
    }
    if (found.length === 0) throw e;
    return found;
  }
}

const sumInsights = (data: Awaited<ReturnType<InstagramApi["mediaInsights"]>>["data"]) =>
  data.flatMap((d) => {
    const total = d.total_value?.value;
    if (total !== undefined) return [{ name: d.name, value: total }];
    const vals = d.values?.map((v) => v.value) ?? [];
    if (vals.length === 0) return [];
    return [{ name: d.name, value: vals.reduce((a, b) => a + b, 0) }];
  });

export function createInstagramReader(api: InstagramApi): PlatformReader {
  const listPostsPage: NonNullable<PlatformReader["listPostsPage"]> = async ({ accessToken }, { limit, cursor }) => {
    const res = await api.listMedia(accessToken, limit, cursor);
    return {
      items: res.data.map((m) => ({
        id: m.id,
        mediaType: m.media_product_type ?? m.media_type,
        ...(m.caption !== undefined && { caption: m.caption }),
        ...(m.permalink !== undefined && { permalink: m.permalink }),
        ...(m.timestamp !== undefined && { postedAt: m.timestamp }),
        ...(m.like_count !== undefined && { likes: m.like_count }),
        ...(m.comments_count !== undefined && { comments: m.comments_count }),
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
        text: c.text,
        ...(c.username !== undefined && { username: c.username }),
        ...(c.timestamp !== undefined && { timestamp: c.timestamp }),
      })),
      ...(res.paging?.next && res.paging.cursors?.after && { nextCursor: res.paging.cursors.after }),
    };
  };

  return {
    async getProfile({ accessToken }) {
      const me = await api.me(accessToken);
      return {
        handle: `@${me.username}`,
        ...(me.name !== undefined && { name: me.name }),
        ...(me.account_type !== undefined && { accountType: me.account_type }),
        ...(me.followers_count !== undefined && { followers: me.followers_count }),
        ...(me.follows_count !== undefined && { following: me.follows_count }),
        ...(me.media_count !== undefined && { mediaCount: me.media_count }),
      };
    },

    listPosts: async (ctx, opts) => (await listPostsPage(ctx, opts)).items,
    listPostsPage,

    async getPostInsights({ accessToken }, postId) {
      const metrics = [...INSIGHT_METRICS, ...VIDEO_EXTRA];
      const data = await fetchIgWithFallback(metrics, (m) => api.mediaInsights(accessToken, postId, m));
      return data.flatMap((d) => {
        const value = d.total_value?.value ?? d.values?.[0]?.value;
        return value === undefined ? [] : [{ name: d.name, value }];
      });
    },

    async getVideoRetention({ accessToken }, postId) {
      const data = await fetchIgWithFallback(REELS_RETENTION_METRICS, (m) => api.mediaInsights(accessToken, postId, m));
      const values = Object.fromEntries(
        data.flatMap((d) => {
          const v = d.total_value?.value ?? d.values?.[0]?.value;
          return v === undefined ? [] : [[d.name, v] as const];
        }),
      );
      const avgMs = values["ig_reels_avg_watch_time"];
      const skipRate = values["reels_skip_rate"];
      return {
        platform: "instagram",
        postId,
        ...(avgMs !== undefined && { avgWatchSeconds: Math.round((avgMs / 1000) * 100) / 100 }),
        ...(skipRate !== undefined && { skipRatePct: Math.round(skipRate * 100) / 100 }),
        curveSupported: false,
        note: "Instagram Graph API provides aggregate watch time and 3-second skip rate for Reels, but does not expose a per-second retention curve (available only inside the Instagram app).",
        points: [],
      };
    },

    async getAccountInsights({ account, accessToken }, { days }) {
      const igId = account.externalId;
      if (!igId) throw new AppError("INVALID_INPUT", "Instagram account has no id; reconnect it");
      const until = Math.floor(Date.now() / 1000);
      const since = until - Math.max(1, days) * 86_400;
      return sumInsights(
        await fetchIgWithFallback(ACCOUNT_METRICS, (m) => api.accountInsights(accessToken, igId, m, since, until)),
      );
    },

    async getPublishingLimit({ account, accessToken }) {
      if (!account.externalId) throw new AppError("INVALID_INPUT", "Instagram account has no id; reconnect it");
      const row = (await api.publishingLimit(accessToken, account.externalId)).data[0];
      return {
        usage: row?.quota_usage ?? 0,
        total: row?.config?.quota_total ?? 100,
        durationSeconds: row?.config?.quota_duration ?? 86_400,
      };
    },

    listComments: async (ctx, postId, opts) => (await listCommentsPage(ctx, postId, opts)).items,
    listCommentsPage,
  };
}
