import * as z from "zod";

/** Response shapes of LinkedIn OAuth and the "Share on LinkedIn" APIs. Everything from LinkedIn is validated here. */

export const tokenResponse = z.object({
  access_token: z.string(),
  expires_in: z.number(),
  refresh_token: z.string().optional(),
  refresh_token_expires_in: z.number().optional(),
  scope: z.string().optional(),
});

/** OpenID Connect userinfo. `sub` is the member id used in `urn:li:person:<sub>`. */
export const userinfo = z.object({ sub: z.string(), name: z.string().optional() });

export const registerUpload = z.object({
  value: z.object({
    asset: z.string(),
    uploadMechanism: z.object({
      "com.linkedin.digitalmedia.uploading.MediaUploadHttpRequest": z.object({
        uploadUrl: z.string(),
        headers: z.record(z.string(), z.string()).optional(),
      }),
    }),
  }),
});

/** GET /assets/{id}: processing state of an uploaded asset (video needs AVAILABLE before it can be posted). */
export const assetStatus = z.object({ recipes: z.array(z.object({ status: z.string() })) });

/** API errors: { status, serviceErrorCode, code, message }. OAuth errors: { error, error_description }. */
export const apiError = z.object({ status: z.number().optional(), message: z.string().optional() });
export const oauthError = z.object({ error: z.string(), error_description: z.string().optional() });
