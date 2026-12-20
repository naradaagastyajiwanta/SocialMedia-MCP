import * as z from "zod";

/** Response shapes of LinkedIn OAuth, OpenID Connect, and Versioned REST API (/rest/*). */

export const tokenResponse = z.object({
  access_token: z.string(),
  expires_in: z.number(),
  refresh_token: z.string().optional(),
  refresh_token_expires_in: z.number().optional(),
  scope: z.string().optional(),
});

/** OpenID Connect userinfo. `sub` is the member id used in `urn:li:person:<sub>`. */
export const userinfo = z.object({ sub: z.string(), name: z.string().optional() });

export const initializeImageUpload = z.object({
  value: z.object({
    uploadUrl: z.string(),
    image: z.string(),
  }),
});

export const initializeDocumentUpload = z.object({
  value: z.object({
    uploadUrl: z.string(),
    document: z.string(),
  }),
});

export const initializeVideoUpload = z.object({
  value: z.object({
    video: z.string(),
    uploadToken: z.string().optional(),
    uploadInstructions: z.array(
      z.object({
        uploadUrl: z.string(),
        firstByte: z.number(),
        lastByte: z.number(),
      }),
    ),
  }),
});

export const videoStatus = z.object({
  status: z.string(),
});

/** API errors: { status, serviceErrorCode, code, message }. OAuth errors: { error, error_description }. */
export const apiError = z.object({ status: z.number().optional(), message: z.string().optional() });
export const oauthError = z.object({ error: z.string(), error_description: z.string().optional() });
