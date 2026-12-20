import { AppError } from "../../core/errors.js";
import type { Draft, MediaItem, PublishResult } from "../../domain/types.js";
import type { FacebookApi } from "./api.js";
import { facebookVideoMode } from "./validate.js";

export interface PublishTuning {
  sleep: (ms: number) => Promise<void>;
  pollIntervalMs: number;
  pollMaxAttempts: number;
}

export const DEFAULT_TUNING: PublishTuning = {
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  pollIntervalMs: 5_000,
  pollMaxAttempts: 24,
};

export interface FacebookTarget {
  pageId: string;
  accessToken: string;
}

function normalizePermalink(url?: string): string | undefined {
  if (!url) return undefined;
  return url.startsWith("/") ? `https://www.facebook.com${url}` : url;
}

async function resolveUrl(
  api: FacebookApi,
  token: string,
  objectId: string,
  fallback?: string,
): Promise<string | undefined> {
  const link = await api.permalink(token, objectId).catch(() => undefined);
  return normalizePermalink(link?.permalink_url) ?? fallback;
}

function wrapNetwork(message: string, e: unknown): never {
  if (e instanceof AppError && e.code === "NETWORK") {
    throw new AppError("NETWORK", message, { cause: e });
  }
  throw e;
}

const scheduledParams = (draft: Draft): Record<string, string> => {
  const sched = draft.options["scheduled_publish_time"];
  if (typeof sched === "number" && Number.isInteger(sched) && sched > 0) {
    return { published: "false", scheduled_publish_time: String(sched) };
  }
  return {};
};

async function publishTextOrLink(api: FacebookApi, target: FacebookTarget, draft: Draft): Promise<PublishResult> {
  const params: Record<string, string> = { ...scheduledParams(draft) };
  if (draft.caption) params["message"] = draft.caption;
  if (typeof draft.options["link"] === "string") params["link"] = draft.options["link"];

  const res = await api
    .publishFeed(target.accessToken, target.pageId, params)
    .catch((e: unknown) =>
      wrapNetwork("Could not confirm whether Facebook published the post. Check the Page before retrying.", e),
    );
  const url = await resolveUrl(api, target.accessToken, res.id);
  return { ok: true, postId: res.id, ...(url && { url }) };
}

async function publishSinglePhoto(
  api: FacebookApi,
  target: FacebookTarget,
  photo: MediaItem,
  draft: Draft,
): Promise<PublishResult> {
  const sched = scheduledParams(draft);
  const params: Record<string, string> = { url: photo.url, published: "true", ...sched };
  if (draft.caption) params["message"] = draft.caption;

  const res = await api
    .uploadPhoto(target.accessToken, target.pageId, params)
    .catch((e: unknown) =>
      wrapNetwork("Could not confirm whether Facebook published the photo. Check the Page before retrying.", e),
    );
  const postId = res.post_id ?? res.id;
  const url = await resolveUrl(api, target.accessToken, postId);
  return { ok: true, postId, ...(url && { url }) };
}

async function publishMultiPhoto(
  api: FacebookApi,
  target: FacebookTarget,
  photos: MediaItem[],
  draft: Draft,
): Promise<PublishResult> {
  const params: Record<string, string> = { ...scheduledParams(draft) };
  if (draft.caption) params["message"] = draft.caption;

  for (const [index, photo] of photos.entries()) {
    const uploaded = await api.uploadPhoto(target.accessToken, target.pageId, { url: photo.url, published: "false" });
    params[`attached_media[${index}]`] = JSON.stringify({ media_fbid: uploaded.id });
  }

  const res = await api
    .publishFeed(target.accessToken, target.pageId, params)
    .catch((e: unknown) =>
      wrapNetwork(
        "Could not confirm whether Facebook published the multi-photo post. Check the Page before retrying.",
        e,
      ),
    );
  const url = await resolveUrl(api, target.accessToken, res.id);
  return { ok: true, postId: res.id, ...(url && { url }) };
}

async function publishFeedVideo(
  api: FacebookApi,
  target: FacebookTarget,
  video: MediaItem,
  draft: Draft,
): Promise<PublishResult> {
  const params: Record<string, string> = { file_url: video.url, published: "true", ...scheduledParams(draft) };
  if (draft.caption) params["description"] = draft.caption;
  if (typeof draft.options["title"] === "string") params["title"] = draft.options["title"];

  const res = await api
    .publishVideo(target.accessToken, target.pageId, params)
    .catch((e: unknown) =>
      wrapNetwork("Could not confirm whether Facebook published the video. Check the Page before retrying.", e),
    );
  const url = await resolveUrl(
    api,
    target.accessToken,
    res.id,
    `https://www.facebook.com/${target.pageId}/videos/${res.id}`,
  );
  return { ok: true, postId: res.id, ...(url && { url }) };
}

async function waitForReelUpload(api: FacebookApi, token: string, videoId: string, t: PublishTuning): Promise<void> {
  for (let attempt = 1; attempt <= t.pollMaxAttempts; attempt++) {
    const { status } = await api.reelStatus(token, videoId);
    const upload = status.uploading_phase;
    const processing = status.processing_phase;

    if (upload?.status === "error" || processing?.status === "error" || status.video_status === "error") {
      const reason = upload?.error?.message ?? processing?.error?.message;
      throw new AppError("PLATFORM_REJECTED", `Facebook could not process the Reel${reason ? `: ${reason}` : ""}`);
    }
    if (upload?.status === "complete") return;
    if (attempt < t.pollMaxAttempts) await t.sleep(t.pollIntervalMs);
  }
  throw new AppError(
    "PLATFORM_REJECTED",
    "Facebook is still receiving the Reel upload. Nothing was published; try again in a few minutes.",
  );
}

async function publishReel(
  api: FacebookApi,
  target: FacebookTarget,
  video: MediaItem,
  draft: Draft,
  t: PublishTuning,
): Promise<PublishResult> {
  const start = await api.startReel(target.accessToken, target.pageId);
  await api.uploadReelUrl(target.accessToken, start.upload_url, video.url);
  await waitForReelUpload(api, target.accessToken, start.video_id, t);

  const finishParams: Record<string, string> = { video_id: start.video_id, video_state: "PUBLISHED" };
  if (draft.caption) finishParams["description"] = draft.caption;
  if (typeof draft.options["share_to_feed"] === "boolean") {
    finishParams["share_to_feed"] = String(draft.options["share_to_feed"]);
  }

  await api
    .finishReel(target.accessToken, target.pageId, finishParams)
    .catch((e: unknown) =>
      wrapNetwork(
        `Could not confirm whether Facebook published the Reel (video ${start.video_id}). Check the Page before retrying.`,
        e,
      ),
    );

  const url = await resolveUrl(api, target.accessToken, start.video_id);
  return { ok: true, postId: start.video_id, ...(url && { url }) };
}

export async function publishToFacebook(
  api: FacebookApi,
  target: FacebookTarget,
  draft: Draft,
  t: PublishTuning,
): Promise<PublishResult> {
  const [first, ...rest] = draft.media;
  let result: PublishResult;
  if (!first) result = await publishTextOrLink(api, target, draft);
  else if (first.type === "video") {
    result =
      facebookVideoMode(draft) === "reel"
        ? await publishReel(api, target, first, draft, t)
        : await publishFeedVideo(api, target, first, draft);
  } else {
    result =
      rest.length === 0
        ? await publishSinglePhoto(api, target, first, draft)
        : await publishMultiPhoto(api, target, draft.media, draft);
  }

  // Optional first comment (best-effort after immediate publish; skipped for natively scheduled posts).
  const firstComment = draft.options["first_comment"];
  const isScheduled = typeof draft.options["scheduled_publish_time"] === "number";
  if (result.ok && result.postId && !isScheduled && typeof firstComment === "string" && firstComment.trim()) {
    await api.postComment(target.accessToken, result.postId, firstComment.trim()).catch(() => undefined);
  }
  return result;
}

export async function removeFromFacebook(api: FacebookApi, accessToken: string, postId: string): Promise<void> {
  await api.deleteObject(accessToken, postId);
}
