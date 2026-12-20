import { AppError } from "../../core/errors.js";
import type { CommentItem } from "../../domain/types.js";
import type { PlatformReader } from "../types.js";
import type { BlueskyApi } from "./api.js";
import { rkeyOfUri } from "./publish.js";
import type { ThreadReplyNode } from "./schemas.js";

const toComment = (node: ThreadReplyNode): CommentItem | undefined => {
  const p = node.post;
  if (!p) return undefined;
  const replies = (node.replies ?? []).map(toComment).filter((c): c is CommentItem => Boolean(c));
  return {
    id: p.uri,
    text: p.record?.text ?? "",
    username: `@${p.author.handle}`,
    ...(p.record?.createdAt && { timestamp: p.record.createdAt }),
    ...(p.replyCount !== undefined && { replyCount: p.replyCount }),
    ...(replies.length > 0 && { replies }),
  };
};

export function createBlueskyReader(api: BlueskyApi): PlatformReader {
  const listPostsPage: NonNullable<PlatformReader["listPostsPage"]> = async ({ account }, { limit, cursor }) => {
    const actor = account.externalId ?? account.handle.replace(/^@/, "");
    const res = await api.getAuthorFeed(actor, limit, cursor);
    return {
      items: res.feed.map(({ post }) => {
        const rkey = rkeyOfUri(post.uri);
        return {
          id: post.uri,
          mediaType: "POST",
          ...(post.record?.text !== undefined && { caption: post.record.text }),
          ...(rkey && { permalink: `https://bsky.app/profile/${post.author.handle}/post/${rkey}` }),
          ...(post.record?.createdAt && { postedAt: post.record.createdAt }),
          ...(post.likeCount !== undefined && { likes: post.likeCount }),
          ...(post.replyCount !== undefined && { comments: post.replyCount }),
        };
      }),
      ...(res.cursor && { nextCursor: res.cursor }),
    };
  };

  return {
    async getProfile({ account }) {
      const actor = account.externalId ?? account.handle.replace(/^@/, "");
      const p = await api.getProfile(actor);
      return {
        handle: `@${p.handle}`,
        ...(p.displayName && { name: p.displayName }),
        ...(p.followersCount !== undefined && { followers: p.followersCount }),
        ...(p.followsCount !== undefined && { following: p.followsCount }),
        ...(p.postsCount !== undefined && { mediaCount: p.postsCount }),
      };
    },

    listPosts: async (ctx, opts) => (await listPostsPage(ctx, opts)).items,
    listPostsPage,

    async getPostInsights(_ctx, postId) {
      const post = (await api.getPosts([postId])).posts[0];
      if (!post) throw new AppError("NOT_FOUND", `Bluesky post ${postId} not found`);
      return [
        ["likes", post.likeCount],
        ["reposts", post.repostCount],
        ["comments", post.replyCount],
        ["quotes", post.quoteCount],
      ].flatMap(([name, value]) => (value === undefined ? [] : [{ name: name as string, value: value as number }]));
    },

    async listComments(_ctx, postId, { limit }) {
      const res = await api.getPostThread(postId);
      return (res.thread.replies ?? [])
        .map(toComment)
        .filter((c): c is CommentItem => Boolean(c))
        .slice(0, limit);
    },
  };
}
