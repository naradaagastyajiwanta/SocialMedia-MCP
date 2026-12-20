import * as z from "zod";

/** Response shapes of Google OAuth and the YouTube Data API v3. Everything from Google is validated here. */

export const tokenResponse = z.object({
  access_token: z.string(),
  expires_in: z.number(),
  refresh_token: z.string().optional(),
  scope: z.string().optional(),
});

// Counts arrive as strings ("1204"); a hidden subscriber count is simply absent.
const count = z.string().optional();

export const channelList = z.object({
  items: z
    .array(
      z.object({
        id: z.string(),
        snippet: z.object({ title: z.string(), customUrl: z.string().optional() }).optional(),
        statistics: z.object({ subscriberCount: count, viewCount: count, videoCount: count }).optional(),
        contentDetails: z
          .object({ relatedPlaylists: z.object({ uploads: z.string().optional() }).optional() })
          .optional(),
      }),
    )
    .default([]),
});

export const playlistItems = z.object({
  nextPageToken: z.string().optional(),
  items: z.array(z.object({ contentDetails: z.object({ videoId: z.string() }) })).default([]),
});

export const videoList = z.object({
  items: z
    .array(
      z.object({
        id: z.string(),
        snippet: z
          .object({
            title: z.string().optional(),
            description: z.string().optional(),
            categoryId: z.string().optional(),
            tags: z.array(z.string()).optional(),
            publishedAt: z.string().optional(),
          })
          .optional(),
        statistics: z.object({ viewCount: count, likeCount: count, commentCount: count }).optional(),
        status: z
          .object({ privacyStatus: z.string().optional(), selfDeclaredMadeForKids: z.boolean().optional() })
          .optional(),
        contentDetails: z.object({ duration: z.string().optional() }).optional(),
      }),
    )
    .default([]),
});

const commentItemSchema = z.object({
  id: z.string(),
  snippet: z.object({
    textOriginal: z.string().optional(),
    textDisplay: z.string().optional(),
    authorDisplayName: z.string().optional(),
    publishedAt: z.string().optional(),
  }),
});

export const commentThreads = z.object({
  nextPageToken: z.string().optional(),
  items: z
    .array(
      z.object({
        snippet: z.object({
          totalReplyCount: z.number().optional(),
          topLevelComment: commentItemSchema,
        }),
        replies: z.object({ comments: z.array(commentItemSchema).default([]) }).optional(),
      }),
    )
    .default([]),
});

export const uploadedVideo = z.object({ id: z.string() });
export const analyticsReport = z.object({
  columnHeaders: z.array(z.object({ name: z.string() })).default([]),
  rows: z.array(z.array(z.union([z.string(), z.number()]))).default([]),
});

export const createdCommentThread = z.object({
  id: z.string(),
  snippet: z.object({ topLevelComment: z.object({ id: z.string() }).optional() }).optional(),
});
export const createdComment = z.object({ id: z.string() });

/** Two error shapes: API errors ({error:{...}}) and OAuth errors ({error:"invalid_grant"}). */
export const apiError = z.object({
  error: z.object({
    code: z.number().optional(),
    message: z.string().optional(),
    errors: z.array(z.object({ reason: z.string().optional() })).optional(),
  }),
});
export const oauthError = z.object({ error: z.string(), error_description: z.string().optional() });
