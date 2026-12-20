import * as z from "zod";

/** Response shapes of AT Protocol / Bluesky XRPC endpoints. */

export const session = z.object({
  did: z.string(),
  handle: z.string(),
  accessJwt: z.string(),
  refreshJwt: z.string(),
});

export const blobRef = z.object({
  blob: z.object({
    $type: z.string().optional(),
    ref: z.object({ $link: z.string() }),
    mimeType: z.string(),
    size: z.number(),
  }),
});

export const createRecord = z.object({
  uri: z.string(),
  cid: z.string(),
});

export const profile = z.object({
  did: z.string(),
  handle: z.string(),
  displayName: z.string().optional(),
  followersCount: z.number().optional(),
  followsCount: z.number().optional(),
  postsCount: z.number().optional(),
});

const postRecord = z.object({
  text: z.string().optional(),
  createdAt: z.string().optional(),
  reply: z.object({ root: z.object({ uri: z.string(), cid: z.string() }) }).optional(),
});

export const postView = z.object({
  uri: z.string(),
  cid: z.string(),
  author: z.object({ handle: z.string(), did: z.string().optional() }),
  record: postRecord.optional(),
  likeCount: z.number().optional(),
  repostCount: z.number().optional(),
  replyCount: z.number().optional(),
  quoteCount: z.number().optional(),
  indexedAt: z.string().optional(),
});

export const authorFeed = z.object({
  cursor: z.string().optional(),
  feed: z.array(z.object({ post: postView })).default([]),
});

export const postsList = z.object({
  posts: z.array(postView).default([]),
});

export interface ThreadReplyNode {
  post?: z.infer<typeof postView> | undefined;
  replies?: ThreadReplyNode[] | undefined;
}

const threadNode: z.ZodType<ThreadReplyNode> = z.lazy(() =>
  z.object({
    post: postView.optional(),
    replies: z.array(threadNode).optional(),
  }),
);

export const postThread = z.object({
  thread: z.object({
    post: postView.optional(),
    parent: threadNode.optional(),
    replies: z.array(threadNode).optional(),
  }),
});

export const atError = z.object({
  error: z.string().optional(),
  message: z.string().optional(),
});
