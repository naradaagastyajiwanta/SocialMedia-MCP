import * as z from "zod";

/** Response shapes of TikTok OAuth, Display API v2, and Content Posting API v2. */

export const apiErrorEnvelope = z.object({
  error: z.object({
    code: z.string(),
    message: z.string().optional(),
    log_id: z.string().optional(),
  }),
});

export const oauthError = z.object({
  error: z.string(),
  error_description: z.string().optional(),
  log_id: z.string().optional(),
});

export const tokenResponse = z.object({
  access_token: z.string(),
  expires_in: z.number(),
  open_id: z.string(),
  refresh_token: z.string().optional(),
  refresh_expires_in: z.number().optional(),
  scope: z.string().optional(),
  token_type: z.string().optional(),
});

export const userInfoResponse = z.object({
  data: z.object({
    user: z.object({
      open_id: z.string(),
      username: z.string().optional(),
      display_name: z.string().optional(),
      follower_count: z.number().optional(),
      following_count: z.number().optional(),
      video_count: z.number().optional(),
      likes_count: z.number().optional(),
    }),
  }),
  error: apiErrorEnvelope.shape.error.optional(),
});

export const videoItem = z.object({
  id: z.string(),
  title: z.string().optional(),
  video_description: z.string().optional(),
  create_time: z.number().optional(),
  share_url: z.string().optional(),
  view_count: z.number().optional(),
  like_count: z.number().optional(),
  comment_count: z.number().optional(),
  share_count: z.number().optional(),
});

export const videoListResponse = z.object({
  data: z.object({
    videos: z.array(videoItem).default([]),
    cursor: z.number().optional(),
    has_more: z.boolean().optional(),
  }),
  error: apiErrorEnvelope.shape.error.optional(),
});

export const videoQueryResponse = z.object({
  data: z.object({
    videos: z.array(videoItem).default([]),
  }),
  error: apiErrorEnvelope.shape.error.optional(),
});

export const creatorInfoResponse = z.object({
  data: z.object({
    creator_username: z.string().optional(),
    creator_nickname: z.string().optional(),
    privacy_level_options: z.array(z.string()),
    max_video_post_duration_sec: z.number().optional(),
    comment_disabled: z.boolean().optional(),
    duet_disabled: z.boolean().optional(),
    stitch_disabled: z.boolean().optional(),
  }),
  error: apiErrorEnvelope.shape.error.optional(),
});

export const publishInitResponse = z.object({
  data: z.object({
    publish_id: z.string(),
    upload_url: z.string(),
  }),
  error: apiErrorEnvelope.shape.error.optional(),
});

export const photoInitResponse = z.object({
  data: z.object({
    publish_id: z.string(),
  }),
  error: apiErrorEnvelope.shape.error.optional(),
});

export const publishStatusResponse = z.object({
  data: z.object({
    status: z.enum(["PROCESSING_UPLOAD", "PROCESSING_DOWNLOAD", "SEND_TO_USER_INBOX", "PUBLISH_COMPLETE", "FAILED"]),
    fail_reason: z.string().optional(),
    // Official TikTok Content Posting API field name uses this spelling ("publicaly").
    publicaly_available_post_id: z.array(z.union([z.string(), z.number()]).transform(String)).optional(),
  }),
  error: apiErrorEnvelope.shape.error.optional(),
});
