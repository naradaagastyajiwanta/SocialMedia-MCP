import { AppError } from "../../core/errors.js";
import type { CommentItem, Insight } from "../../domain/types.js";
import type { PlatformReader } from "../types.js";
import type { YoutubeApi } from "./api.js";

const num = (v: string | undefined): number | undefined => (v === undefined ? undefined : Number(v));
const watchUrl = (id: string) => `https://www.youtube.com/watch?v=${id}`;
const dayStr = (d: Date) => d.toISOString().slice(0, 10);

function parseIsoDuration(iso?: string): number | undefined {
  if (!iso) return undefined;
  const m = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(iso);
  if (!m) return undefined;
  return Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0);
}

function rowToInsights(columnHeaders: { name: string }[], row: (string | number)[] | undefined): Insight[] {
  if (!row) return [];
  return columnHeaders.flatMap((h, i) => {
    const v = Number(row[i]);
    return Number.isFinite(v) ? [{ name: h.name, value: v }] : [];
  });
}

export function createYoutubeReader(api: YoutubeApi): PlatformReader {
  const listPostsPage: NonNullable<PlatformReader["listPostsPage"]> = async ({ accessToken }, { limit, cursor }) => {
    const uploads = (await api.myChannel(accessToken, "contentDetails")).items[0]?.contentDetails?.relatedPlaylists
      ?.uploads;
    if (!uploads) return { items: [] };
    const pl = await api.playlistItems(accessToken, uploads, limit, cursor);
    const ids = pl.items.map((i) => i.contentDetails.videoId);
    if (ids.length === 0) return { items: [] };
    const { items } = await api.videos(accessToken, ids, "snippet,statistics,status,contentDetails");
    return {
      items: items.map((v) => {
        const durationSeconds = parseIsoDuration(v.contentDetails?.duration);
        return {
          id: v.id,
          mediaType: "VIDEO",
          permalink: watchUrl(v.id),
          ...(v.snippet?.title && { caption: v.snippet.title }),
          ...(v.snippet?.publishedAt && { postedAt: v.snippet.publishedAt }),
          ...(num(v.statistics?.likeCount) !== undefined && { likes: num(v.statistics?.likeCount) }),
          ...(num(v.statistics?.commentCount) !== undefined && { comments: num(v.statistics?.commentCount) }),
          ...(v.status?.privacyStatus && { privacy: v.status.privacyStatus }),
          ...(durationSeconds !== undefined && { durationSeconds, isShort: durationSeconds <= 180 }),
        };
      }),
      ...(pl.nextPageToken && { nextCursor: pl.nextPageToken }),
    };
  };

  const listCommentsPage: NonNullable<PlatformReader["listCommentsPage"]> = async (
    { accessToken },
    postId,
    { limit, cursor },
  ) => {
    const res = await api.commentThreads(accessToken, postId, limit, cursor, true);
    const mapComment = (c: (typeof res.items)[number]["snippet"]["topLevelComment"]): CommentItem => ({
      id: c.id,
      text: c.snippet.textOriginal ?? c.snippet.textDisplay ?? "",
      ...(c.snippet.authorDisplayName && { username: c.snippet.authorDisplayName }),
      ...(c.snippet.publishedAt && { timestamp: c.snippet.publishedAt }),
    });
    return {
      items: res.items.map((item) => {
        const top = mapComment(item.snippet.topLevelComment);
        const replies = item.replies?.comments.map(mapComment);
        return {
          ...top,
          ...(item.snippet.totalReplyCount !== undefined && { replyCount: item.snippet.totalReplyCount }),
          ...(replies && replies.length > 0 && { replies }),
        };
      }),
      ...(res.nextPageToken && { nextCursor: res.nextPageToken }),
    };
  };

  return {
    async getProfile({ accessToken }) {
      const ch = (await api.myChannel(accessToken, "snippet,statistics")).items[0];
      if (!ch) throw new AppError("NOT_FOUND", "No YouTube channel found for this account");
      const s = ch.statistics;
      return {
        handle: ch.snippet?.customUrl ?? ch.snippet?.title ?? ch.id,
        ...(ch.snippet?.title && { name: ch.snippet.title }),
        ...(num(s?.subscriberCount) !== undefined && { followers: num(s?.subscriberCount) as number }),
        ...(num(s?.videoCount) !== undefined && { mediaCount: num(s?.videoCount) as number }),
      };
    },

    listPosts: async (ctx, opts) => (await listPostsPage(ctx, opts)).items,
    listPostsPage,

    async getPostInsights({ accessToken }, postId) {
      const video = (await api.videos(accessToken, [postId], "statistics")).items[0];
      if (!video) throw new AppError("NOT_FOUND", `Video ${postId} not found (it may be deleted or not yours)`);
      const s = video.statistics ?? {};
      const base: Insight[] = [
        ["views", s.viewCount],
        ["likes", s.likeCount],
        ["comments", s.commentCount],
      ].flatMap(([name, v]) => (v === undefined ? [] : [{ name: name as string, value: Number(v) }]));

      // Enrich with Analytics v2 watch-time/retention when authorized; fall back cleanly to Data API v3 stats.
      try {
        const end = new Date();
        const start = new Date(end.getTime() - 90 * 86_400_000);
        const report = await api.analyticsReport(accessToken, {
          ids: "channel==MINE",
          startDate: dayStr(start),
          endDate: dayStr(end),
          metrics: "estimatedMinutesWatched,averageViewDuration,averageViewPercentage,shares,subscribersGained",
          filters: `video==${postId}`,
        });
        base.push(...rowToInsights(report.columnHeaders, report.rows[0]));
      } catch {
        // Older tokens without yt-analytics.readonly still return Data API v3 counts.
      }
      return base;
    },

    async getAccountInsights({ accessToken }, { days }) {
      const end = new Date();
      const start = new Date(end.getTime() - Math.max(1, days) * 86_400_000);
      const report = await api.analyticsReport(accessToken, {
        ids: "channel==MINE",
        startDate: dayStr(start),
        endDate: dayStr(end),
        metrics:
          "views,estimatedMinutesWatched,averageViewDuration,averageViewPercentage,likes,shares,subscribersGained",
      });
      return rowToInsights(report.columnHeaders, report.rows[0]);
    },

    listComments: async (ctx, postId, opts) => (await listCommentsPage(ctx, postId, opts)).items,
    listCommentsPage,
  };
}
