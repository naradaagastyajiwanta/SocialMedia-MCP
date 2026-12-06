import { AppError } from "../../core/errors.js";
import type { PlatformReader } from "../types.js";
import type { InstagramApi } from "./api.js";

/** Metrics requested per media kind. Insights availability differs by kind; failures surface as a readable error. */
const INSIGHT_METRICS = ["reach", "likes", "comments", "saved", "shares", "total_interactions"];
const VIDEO_EXTRA = ["views"];

export function createInstagramReader(api: InstagramApi): PlatformReader {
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

    async listPosts({ accessToken }, { limit }) {
      const { data } = await api.listMedia(accessToken, limit);
      return data.map((m) => ({
        id: m.id,
        mediaType: m.media_product_type ?? m.media_type,
        ...(m.caption !== undefined && { caption: m.caption }),
        ...(m.permalink !== undefined && { permalink: m.permalink }),
        ...(m.timestamp !== undefined && { postedAt: m.timestamp }),
        ...(m.like_count !== undefined && { likes: m.like_count }),
        ...(m.comments_count !== undefined && { comments: m.comments_count }),
      }));
    },

    async getPostInsights({ accessToken }, postId) {
      const metrics = [...INSIGHT_METRICS, ...VIDEO_EXTRA];
      const toInsights = (data: Awaited<ReturnType<InstagramApi["mediaInsights"]>>["data"]) =>
        data.flatMap((d) => {
          const value = d.total_value?.value ?? d.values?.[0]?.value;
          return value === undefined ? [] : [{ name: d.name, value }];
        });
      try {
        return toInsights((await api.mediaInsights(accessToken, postId, metrics)).data);
      } catch (e) {
        // One unsupported metric rejects the whole request. GET is safe to repeat, so ask for each metric on its own.
        if (!(e instanceof AppError) || e.code !== "PLATFORM_REJECTED") throw e;
        const found = [];
        for (const metric of metrics) {
          try {
            found.push(...toInsights((await api.mediaInsights(accessToken, postId, [metric])).data));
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
        text: c.text,
        ...(c.username !== undefined && { username: c.username }),
        ...(c.timestamp !== undefined && { timestamp: c.timestamp }),
      }));
    },
  };
}
