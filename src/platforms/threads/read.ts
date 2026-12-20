import { AppError } from "../../core/errors.js";
import type { Insight } from "../../domain/types.js";
import type { PlatformReader } from "../types.js";
import type { ThreadsApi } from "./api.js";

const POST_METRICS = ["views", "likes", "replies", "reposts", "quotes"];
const USER_METRICS = ["views", "likes", "replies", "reposts", "quotes", "followers_count"];

const toInsights = (data: Awaited<ReturnType<ThreadsApi["mediaInsights"]>>["data"]): Insight[] =>
  data.flatMap((d) => {
    const total = d.total_value?.value;
    if (total !== undefined) return [{ name: d.name, value: total }];
    const vals = d.values?.map((v) => v.value) ?? [];
    if (vals.length === 0) return [];
    return [{ name: d.name, value: vals.reduce((a, b) => a + b, 0) }];
  });

export function createThreadsReader(api: ThreadsApi): PlatformReader {
  const listPostsPage: NonNullable<PlatformReader["listPostsPage"]> = async (
    { account, accessToken },
    { limit, cursor },
  ) => {
    if (!account.externalId) throw new AppError("INVALID_INPUT", "Threads account has no id; reconnect it");
    const res = await api.listThreads(accessToken, account.externalId, limit, cursor);
    return {
      items: res.data.map((t) => ({
        id: t.id,
        mediaType: t.media_type ?? "TEXT",
        ...(t.text !== undefined && { caption: t.text }),
        ...(t.permalink !== undefined && { permalink: t.permalink }),
        ...(t.timestamp !== undefined && { postedAt: t.timestamp }),
      })),
      ...(res.paging?.next && res.paging.cursors?.after && { nextCursor: res.paging.cursors.after }),
    };
  };

  const listCommentsPage: NonNullable<PlatformReader["listCommentsPage"]> = async (
    { accessToken },
    postId,
    { limit, cursor },
  ) => {
    const res = await api.listReplies(accessToken, postId, limit, cursor);
    return {
      items: res.data.map((r) => ({
        id: r.id,
        text: r.text,
        ...(r.username !== undefined && { username: r.username }),
        ...(r.timestamp !== undefined && { timestamp: r.timestamp }),
      })),
      ...(res.paging?.next && res.paging.cursors?.after && { nextCursor: res.paging.cursors.after }),
    };
  };

  return {
    async getProfile({ accessToken }) {
      const me = await api.me(accessToken);
      return { handle: `@${me.username}`, ...(me.name && { name: me.name }) };
    },

    listPosts: async (ctx, opts) => (await listPostsPage(ctx, opts)).items,
    listPostsPage,

    async getPostInsights({ accessToken }, postId) {
      return toInsights((await api.mediaInsights(accessToken, postId, POST_METRICS)).data);
    },

    async getAccountInsights({ account, accessToken }, { days }) {
      if (!account.externalId) throw new AppError("INVALID_INPUT", "Threads account has no id; reconnect it");
      const until = Math.floor(Date.now() / 1000);
      const since = until - Math.max(1, days) * 86_400;
      return toInsights((await api.userInsights(accessToken, account.externalId, USER_METRICS, since, until)).data);
    },

    listComments: async (ctx, postId, opts) => (await listCommentsPage(ctx, postId, opts)).items,
    listCommentsPage,
  };
}
