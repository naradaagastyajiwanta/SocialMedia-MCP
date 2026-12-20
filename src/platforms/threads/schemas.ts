import * as z from "zod";

/** Response shapes of the Meta Threads API (graph.threads.net). */

const idStr = z.union([z.string(), z.number()]).transform(String);

export const shortToken = z.object({ access_token: z.string(), user_id: idStr });
export const longToken = z.object({ access_token: z.string(), expires_in: z.number() });

export const profile = z.object({
  id: idStr,
  username: z.string(),
  name: z.string().optional(),
});

export const idOnly = z.object({ id: idStr });
export const permalink = z.object({ permalink: z.string().optional() });
export const successOnly = z.object({ success: z.boolean().optional() });

export const containerStatus = z.object({
  status: z.enum(["EXPIRED", "ERROR", "FINISHED", "IN_PROGRESS", "PUBLISHED"]),
  error_message: z.string().optional(),
});

const pagingSchema = z
  .object({
    cursors: z.object({ after: z.string().optional(), before: z.string().optional() }).optional(),
    next: z.string().optional(),
  })
  .optional();

export const threadsList = z.object({
  data: z.array(
    z.object({
      id: idStr,
      text: z.string().optional(),
      media_type: z.string().optional(),
      permalink: z.string().optional(),
      timestamp: z.string().optional(),
    }),
  ),
  paging: pagingSchema,
});

export const repliesList = z.object({
  data: z.array(
    z.object({
      id: idStr,
      text: z.string(),
      username: z.string().optional(),
      timestamp: z.string().optional(),
    }),
  ),
  paging: pagingSchema,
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

export const metaError = z.object({
  error: z.object({
    message: z.string().optional(),
    code: z.number().optional(),
    error_subcode: z.number().optional(),
  }),
});
