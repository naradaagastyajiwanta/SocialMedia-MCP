import { AppError } from "../../core/errors.js";
import type { PostSummary } from "../../domain/types.js";
import type { PlatformReader } from "../types.js";
import type { TiktokApi } from "./api.js";

const USER_FIELDS = "open_id,username,display_name,follower_count,following_count,video_count,likes_count";
const VIDEO_FIELDS = "id,title,video_description,create_time,share_url,like_count,comment_count";
const INSIGHT_FIELDS = "id,view_count,like_count,comment_count,share_count";
const PAGE_MAX = 20;
const MAX_PAGES = 5;

export function createTiktokReader(api: TiktokApi): PlatformReader {
  return {
    async getProfile({ accessToken }) {
      const u = await api.userInfo(accessToken, USER_FIELDS);
      return {
        handle: u.username ? `@${u.username}` : (u.display_name ?? u.open_id),
        ...(u.display_name && { name: u.display_name }),
        ...(u.follower_count !== undefined && { followers: u.follower_count }),
        ...(u.following_count !== undefined && { following: u.following_count }),
        ...(u.video_count !== undefined && { mediaCount: u.video_count }),
        ...(u.likes_count !== undefined && { totalLikes: u.likes_count }),
      };
    },

    async listPosts({ accessToken }, { limit }) {
      const posts: PostSummary[] = [];
      let cursor: number | undefined;
      for (let page = 0; page < MAX_PAGES && posts.length < limit; page++) {
        const res = await api.videoList(accessToken, VIDEO_FIELDS, {
          maxCount: Math.min(PAGE_MAX, limit - posts.length),
          ...(cursor !== undefined && { cursor }),
        });
        for (const v of res.videos) {
          const caption = v.video_description || v.title;
          posts.push({
            id: v.id,
            mediaType: "VIDEO",
            ...(caption && { caption }),
            ...(v.share_url && { permalink: v.share_url }),
            ...(v.create_time !== undefined && { postedAt: new Date(v.create_time * 1000).toISOString() }),
            ...(v.like_count !== undefined && { likes: v.like_count }),
            ...(v.comment_count !== undefined && { comments: v.comment_count }),
          });
        }
        if (!res.has_more || res.cursor === undefined) break;
        cursor = res.cursor;
      }
      return posts.slice(0, limit);
    },

    async getPostInsights({ accessToken }, postId) {
      const video = (await api.videoQuery(accessToken, INSIGHT_FIELDS, [postId]))[0];
      if (!video) throw new AppError("NOT_FOUND", `Video ${postId} not found (it may be deleted or not yours)`);
      return [
        ["views", video.view_count],
        ["likes", video.like_count],
        ["comments", video.comment_count],
        ["shares", video.share_count],
      ].flatMap(([name, value]) => (value === undefined ? [] : [{ name: name as string, value: value as number }]));
    },

    listComments: () =>
      Promise.reject(new AppError("NOT_IMPLEMENTED", "Reading comments is not offered by the TikTok API")),
  };
}
