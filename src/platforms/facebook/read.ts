import { AppError } from "../../core/errors.js";
import type { Insight, RetentionPoint } from "../../domain/types.js";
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
const POST_RETENTION_METRICS = ["post_video_retention_graph", "post_video_avg_time_watched"];
const VIDEO_RETENTION_METRICS = ["total_video_retention_graph", "total_video_avg_time_watched", "total_video_length"];

type InsightResponseData = Awaited<ReturnType<FacebookApi["postInsights"]>>["data"];

async function fetchWithFallback(
  metrics: string[],
  fetchBatch: (m: string[]) => Promise<{ data: InsightResponseData }>,
): Promise<InsightResponseData> {
  try {
    return (await fetchBatch(metrics)).data;
  } catch (e) {
    // One unsupported metric (e.g. for text-only posts or small Pages) rejects the batch; retry one by one.
    if (!(e instanceof AppError) || e.code !== "PLATFORM_REJECTED") throw e;
    const found: InsightResponseData = [];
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

function flattenInsights(data: InsightResponseData): Insight[] {
  const out: Insight[] = [];
  for (const item of data) {
    const val = item.values?.[0]?.value;
    if (val === undefined) continue;
    if (typeof val === "number") {
      out.push({ name: item.name, value: val });
    } else if (!Array.isArray(val)) {
      for (const [key, num] of Object.entries(val)) {
        out.push({ name: `${item.name}.${key}`, value: num });
      }
    }
  }
  return out;
}

function parseFacebookRetention(
  val: NonNullable<InsightResponseData[number]["values"]>[number]["value"] | undefined,
  durationSeconds?: number,
): RetentionPoint[] {
  if (val === undefined || typeof val === "number") return [];
  const rawPoints = Array.isArray(val)
    ? val.map((entry, idx) => ({ idx: entry.id ?? idx, watchPct: entry.percentageOfAllViews }))
    : Object.entries(val)
        .map(([k, v]) => ({ idx: Number(k), watchPct: v }))
        .filter((p) => Number.isFinite(p.idx));
  if (rawPoints.length === 0) return [];
  rawPoints.sort((a, b) => a.idx - b.idx);
  const maxIdx = Math.max(rawPoints[rawPoints.length - 1]!.idx, 0);
  return rawPoints.map((p) => {
    const position = maxIdx > 0 ? Math.round((p.idx / maxIdx) * 1000) / 1000 : 0;
    return {
      position,
      ...(durationSeconds !== undefined && { seconds: Math.round(position * durationSeconds * 10) / 10 }),
      watchPct: Math.round(p.watchPct * 100) / 100,
    };
  });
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
      return flattenInsights(await fetchWithFallback(INSIGHT_METRICS, (m) => api.postInsights(accessToken, postId, m)));
    },

    async getVideoRetention({ accessToken }, postId) {
      const isPagePost = postId.includes("_");
      const data = await fetchWithFallback(isPagePost ? POST_RETENTION_METRICS : VIDEO_RETENTION_METRICS, (m) =>
        isPagePost ? api.postInsights(accessToken, postId, m) : api.videoInsights(accessToken, postId, m),
      );
      const byName = new Map(data.map((d) => [d.name, d.values?.[0]?.value]));
      const lengthMs = byName.get("total_video_length");
      const durationSeconds = typeof lengthMs === "number" ? Math.round((lengthMs / 1000) * 100) / 100 : undefined;
      const avgMs = byName.get("post_video_avg_time_watched") ?? byName.get("total_video_avg_time_watched");
      const avgWatchSeconds = typeof avgMs === "number" ? Math.round((avgMs / 1000) * 100) / 100 : undefined;
      const graphVal = byName.get("post_video_retention_graph") ?? byName.get("total_video_retention_graph");
      const points = parseFacebookRetention(graphVal, durationSeconds);
      return {
        platform: "facebook",
        postId,
        ...(durationSeconds !== undefined && { durationSeconds }),
        ...(avgWatchSeconds !== undefined && { avgWatchSeconds }),
        curveSupported: true,
        ...(points.length === 0 && {
          note: "No retention graph returned (post may not be a video/Reel, or Meta returned empty insights for this format).",
        }),
        points,
      };
    },

    async getAccountInsights({ account, accessToken }, { days }) {
      const pageId = account.externalId;
      if (!pageId) throw new AppError("INVALID_INPUT", "Facebook Page account has no id; reconnect it");
      const until = Math.floor(Date.now() / 1000);
      const since = until - Math.max(1, days) * 86_400;
      return sumPageInsights(
        await fetchWithFallback(PAGE_INSIGHT_METRICS, (m) => api.pageInsights(accessToken, pageId, m, since, until)),
      );
    },

    listComments: async (ctx, postId, opts) => (await listCommentsPage(ctx, postId, opts)).items,
    listCommentsPage,
  };
}
