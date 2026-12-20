import * as z from "zod";

/** Response shapes of the Instagram API with Instagram Login. Everything from Meta is validated here. */

const userId = z.union([z.string(), z.number()]).transform(String);
const one = <T extends z.ZodType>(item: T) =>
  z.union([item, z.object({ data: z.array(item).min(1) }).transform((v) => v.data[0] as z.output<T>)]);

export const shortToken = one(
  z.object({
    access_token: z.string(),
    user_id: userId,
    permissions: z.union([z.string(), z.array(z.string())]).optional(),
  }),
);
export const longToken = z.object({ access_token: z.string(), expires_in: z.number() });

export const profile = one(
  z.object({
    user_id: userId.optional(),
    id: userId.optional(),
    username: z.string(),
    name: z.string().optional(),
    account_type: z.string().optional(),
    followers_count: z.number().optional(),
    follows_count: z.number().optional(),
    media_count: z.number().optional(),
  }),
);

export const idOnly = z.object({ id: z.string() });
export const permalink = z.object({ permalink: z.string().optional() });

export const containerStatus = z.object({
  status_code: z.enum(["EXPIRED", "ERROR", "FINISHED", "IN_PROGRESS", "PUBLISHED"]),
  status: z.string().optional(),
});

const pagingSchema = z
  .object({
    cursors: z.object({ after: z.string().optional(), before: z.string().optional() }).optional(),
    next: z.string().optional(),
  })
  .optional();

export const mediaList = z.object({
  data: z.array(
    z.object({
      id: z.string(),
      caption: z.string().optional(),
      media_type: z.string(),
      media_product_type: z.string().optional(),
      permalink: z.string().optional(),
      timestamp: z.string().optional(),
      like_count: z.number().optional(),
      comments_count: z.number().optional(),
    }),
  ),
  paging: pagingSchema,
});

export const publishingLimit = z.object({
  data: z
    .array(
      z.object({
        quota_usage: z.number().default(0),
        config: z
          .object({
            quota_total: z.number().default(100),
            quota_duration: z.number().default(86_400),
          })
          .optional(),
      }),
    )
    .default([]),
});

export const insights = z.object({
  data: z.array(
    z.object({
      name: z.string(),
      values: z.array(z.object({ value: z.number() })).optional(),
      total_value: z.object({ value: z.number() }).optional(),
    }),
  ),
});

export const comments = z.object({
  data: z.array(
    z.object({ id: z.string(), text: z.string(), timestamp: z.string().optional(), username: z.string().optional() }),
  ),
  paging: pagingSchema,
});

export const successOnly = z.object({ success: z.boolean().optional() });

/** Meta error envelope: { error: { message, type, code, error_subcode } } */
export const metaError = z.object({
  error: z.object({
    message: z.string().optional(),
    code: z.number().optional(),
    error_subcode: z.number().optional(),
  }),
});
