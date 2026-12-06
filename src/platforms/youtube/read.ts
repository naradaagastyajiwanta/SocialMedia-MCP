import { AppError } from "../../core/errors.js";
import type { PlatformReader } from "../types.js";
import type { YoutubeApi } from "./api.js";

const num = (v: string | undefined): number | undefined => (v === undefined ? undefined : Number(v));
const watchUrl = (id: string) => `https://www.youtube.com/watch?v=${id}`;

export function createYoutubeReader(api: YoutubeApi): PlatformReader {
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

    async listPosts({ accessToken }, { limit }) {
      const uploads = (await api.myChannel(accessToken, "contentDetails")).items[0]?.contentDetails?.relatedPlaylists
        ?.uploads;
      if (!uploads) return [];
      const ids = (await api.playlistItems(accessToken, uploads, limit)).items.map((i) => i.contentDetails.videoId);
      if (ids.length === 0) return [];
      const { items } = await api.videos(accessToken, ids, "snippet,statistics");
      return items.map((v) => ({
        id: v.id,
        mediaType: "VIDEO",
        permalink: watchUrl(v.id),
        ...(v.snippet?.title && { caption: v.snippet.title }),
        ...(v.snippet?.publishedAt && { postedAt: v.snippet.publishedAt }),
        ...(num(v.statistics?.likeCount) !== undefined && { likes: num(v.statistics?.likeCount) }),
        ...(num(v.statistics?.commentCount) !== undefined && { comments: num(v.statistics?.commentCount) }),
      }));
    },

    async getPostInsights({ accessToken }, postId) {
      const video = (await api.videos(accessToken, [postId], "statistics")).items[0];
      if (!video) throw new AppError("NOT_FOUND", `Video ${postId} not found (it may be deleted or not yours)`);
      const s = video.statistics ?? {};
      return [
        ["views", s.viewCount],
        ["likes", s.likeCount],
        ["comments", s.commentCount],
      ].flatMap(([name, v]) => (v === undefined ? [] : [{ name: name as string, value: Number(v) }]));
    },

    async listComments({ accessToken }, postId, { limit }) {
      const { items } = await api.commentThreads(accessToken, postId, limit);
      return items.map(({ snippet: { topLevelComment: c } }) => ({
        id: c.id,
        text: c.snippet.textOriginal ?? c.snippet.textDisplay ?? "",
        ...(c.snippet.authorDisplayName && { username: c.snippet.authorDisplayName }),
        ...(c.snippet.publishedAt && { timestamp: c.snippet.publishedAt }),
      }));
    },
  };
}
