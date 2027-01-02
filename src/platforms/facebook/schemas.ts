import * as z from "zod";

/** Response shapes of the Facebook Graph API (Pages API v27.0). Everything from Meta is validated here. */

const idStr = z.union([z.string(), z.number()]).transform(String);

export const oauthToken = z.object({
  access_token: z.string(),
  token_type: z.string().optional(),
  expires_in: z.number().optional(),
});

export const pageEntry = z.object({
  id: idStr,
  name: z.string(),
  username: z.string().optional(),
  access_token: z.string(),
  category: z.string().optional(),
});

export const accountsList = z.object({ data: z.array(pageEntry) });

export const pageProfile = z.object({
  id: idStr,
  name: z.string(),
  username: z.string().optional(),
  category: z.string().optional(),
  followers_count: z.number().optional(),
  fan_count: z.number().optional(),
});

export const idOnly = z.object({ id: idStr });
export const photoPublish = z.object({ id: idStr, post_id: idStr.optional() });
export const permalink = z.object({ permalink_url: z.string().optional() });
export const successOnly = z.object({ success: z.boolean().optional() });

export const reelStart = z.object({ video_id: idStr, upload_url: z.string() });
export const reelPhase = z.object({
  status: z.string(),
  error: z.object({ message: z.string().optional() }).optional(),
});
export const reelStatus = z.object({
  status: z.object({
    video_status: z.string().optional(),
    uploading_phase: reelPhase.optional(),
    processing_phase: reelPhase.optional(),
    publishing_phase: reelPhase.optional(),
  }),
});

const pagingSchema = z
  .object({
    cursors: z.object({ after: z.string().optional(), before: z.string().optional() }).optional(),
    next: z.string().optional(),
  })
  .optional();

export const postList = z.object({
  data: z.array(
    z.object({
      id: idStr,
      message: z.string().optional(),
      created_time: z.string().optional(),
      permalink_url: z.string().optional(),
      attachments: z.object({ data: z.array(z.object({ media_type: z.string().optional() })) }).optional(),
      likes: z.object({ summary: z.object({ total_count: z.number().optional() }).optional() }).optional(),
      comments: z.object({ summary: z.object({ total_count: z.number().optional() }).optional() }).optional(),
    }),
  ),
  paging: pagingSchema,
});

export const retentionBucket = z.object({
  id: z.number().optional(),
  name: z.string().optional(),
  percentageOfAllViews: z.number(),
});
export const insightValue = z.union([z.number(), z.record(z.string(), z.number()), z.array(retentionBucket)]);
export const insights = z.object({
  data: z.array(
    z.object({
      name: z.string(),
      values: z.array(z.object({ value: insightValue })).optional(),
    }),
  ),
});

export const comments = z.object({
  data: z.array(
    z.object({
      id: idStr,
      message: z.string(),
      created_time: z.string().optional(),
      from: z.object({ name: z.string().optional() }).optional(),
    }),
  ),
  paging: pagingSchema,
});

/** Meta error envelope: { error: { message, error_user_msg, type, code, error_subcode } } */
export const metaError = z.object({
  error: z.object({
    message: z.string().optional(),
    error_user_msg: z.string().optional(),
    code: z.number().optional(),
    error_subcode: z.number().optional(),
  }),
});
