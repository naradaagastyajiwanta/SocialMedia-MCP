import { AppError } from "../../core/errors.js";
import type { FetchedMedia } from "../../core/media-download.js";
import type { Account, Draft, PublishResult } from "../../domain/types.js";
import type { LinkedinApi } from "./api.js";
import { linkedinVisibility } from "./validate.js";

export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
/** LinkedIn accepts single-request uploads below 200 MB; larger files need multipart (not implemented). */
export const MAX_VIDEO_BYTES = 200 * 1024 * 1024;

export interface PublishTuning {
  sleep: (ms: number) => Promise<void>;
  /** How often the uploaded video is checked, and how many times, before giving up (nothing is published). */
  pollIntervalMs: number;
  pollMaxAttempts: number;
}

export const DEFAULT_TUNING: PublishTuning = {
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  pollIntervalMs: 5_000,
  pollMaxAttempts: 36,
};

export type Download = (url: string, opts: { maxBytes: number }) => Promise<FetchedMedia>;

async function uploadImage(
  api: LinkedinApi,
  token: string,
  owner: string,
  url: string,
  download: Download,
): Promise<string> {
  const file = await download(url, { maxBytes: MAX_IMAGE_BYTES });
  if (!file.contentType.startsWith("image/"))
    throw new AppError("INVALID_INPUT", `The URL did not return an image (content type ${file.contentType})`);
  const { asset, uploadUrl } = await api.registerUpload(token, owner, "image");
  await api.uploadBinary(token, uploadUrl, file.blob);
  return asset;
}

async function waitUntilAvailable(api: LinkedinApi, token: string, asset: string, t: PublishTuning): Promise<void> {
  for (let attempt = 1; attempt <= t.pollMaxAttempts; attempt++) {
    const statuses = await api.assetStatuses(token, asset);
    const failed = statuses.find((s) => s === "CLIENT_ERROR" || s === "SERVER_ERROR" || s === "INCOMPLETE");
    if (failed) throw new AppError("PLATFORM_REJECTED", `LinkedIn could not process the video (${failed})`);
    if (statuses.length > 0 && statuses.every((s) => s === "AVAILABLE")) return;
    if (attempt < t.pollMaxAttempts) await t.sleep(t.pollIntervalMs);
  }
  throw new AppError(
    "PLATFORM_REJECTED",
    "LinkedIn is still processing the video. Nothing was published; try again in a few minutes.",
  );
}

async function uploadVideo(
  api: LinkedinApi,
  token: string,
  owner: string,
  url: string,
  download: Download,
  t: PublishTuning,
): Promise<string> {
  const file = await download(url, { maxBytes: MAX_VIDEO_BYTES });
  if (!file.contentType.startsWith("video/"))
    throw new AppError("INVALID_INPUT", `The URL did not return a video (content type ${file.contentType})`);
  const { asset, uploadUrl, uploadHeaders } = await api.registerUpload(token, owner, "video");
  await api.uploadBinary(token, uploadUrl, file.blob, { headers: uploadHeaders, timeoutMs: 600_000 });
  await waitUntilAvailable(api, token, asset, t);
  return asset;
}

/**
 * Upload the media (nothing is public yet; a video is also waited on until LinkedIn has processed it), then create the post once. `createPost` is never retried:
 * if its outcome is unknown the error says so instead of risking a duplicate post.
 */
export async function publishToLinkedin(
  api: LinkedinApi,
  token: string,
  account: Account,
  draft: Draft,
  download: Download,
  tuning: PublishTuning = DEFAULT_TUNING,
): Promise<PublishResult> {
  if (!account.externalId) throw new AppError("INVALID_INPUT", "LinkedIn account has no member id; reconnect it");
  const author = `urn:li:person:${account.externalId}`;

  const assets: string[] = [];
  for (const item of draft.media)
    assets.push(
      item.type === "video"
        ? await uploadVideo(api, token, author, item.url, download, tuning)
        : await uploadImage(api, token, author, item.url, download),
    );
  const category = draft.media.some((m) => m.type === "video") ? "VIDEO" : assets.length > 0 ? "IMAGE" : "NONE";

  const post = {
    author,
    lifecycleState: "PUBLISHED",
    specificContent: {
      "com.linkedin.ugc.ShareContent": {
        shareCommentary: { text: draft.caption },
        shareMediaCategory: category,
        ...(assets.length > 0 && { media: assets.map((media) => ({ status: "READY", media })) }),
      },
    },
    visibility: { "com.linkedin.ugc.MemberNetworkVisibility": linkedinVisibility(draft).toUpperCase() },
  };

  try {
    const urn = await api.createPost(token, post);
    return { ok: true, postId: urn, url: `https://www.linkedin.com/feed/update/${urn}` };
  } catch (e) {
    if (e instanceof AppError && e.code === "NETWORK") {
      throw new AppError(
        "NETWORK",
        "Could not confirm whether LinkedIn published the post. Check your profile before retrying.",
        { cause: e },
      );
    }
    throw e;
  }
}

/** Only posts of the form urn:li:share:<digits> or urn:li:ugcPost:<digits> are ever sent to LinkedIn's delete endpoint. */
export async function removeFromLinkedin(api: LinkedinApi, token: string, postId: string): Promise<void> {
  if (!/^urn:li:(share|ugcPost):\d+$/.test(postId))
    throw new AppError("INVALID_INPUT", `Not a LinkedIn post id: ${postId}`);
  await api.deletePost(token, postId);
}
