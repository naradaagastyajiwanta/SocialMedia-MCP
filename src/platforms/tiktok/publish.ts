import { AppError } from "../../core/errors.js";
import type { FetchedMedia } from "../../core/media-download.js";
import type { Draft, PublishResult } from "../../domain/types.js";
import type { TiktokApi } from "./api.js";
import { tiktokMode, tiktokPrivacy } from "./validate.js";

export const MAX_VIDEO_BYTES = 200 * 1024 * 1024;
export const MAX_SINGLE_CHUNK = 64 * 1024 * 1024;
export const DEFAULT_CHUNK_SIZE = 10 * 1024 * 1024;

export interface PublishTuning {
  sleep: (ms: number) => Promise<void>;
  pollIntervalMs: number;
  pollMaxAttempts: number;
}

export const DEFAULT_TUNING: PublishTuning = {
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  pollIntervalMs: 5_000,
  pollMaxAttempts: 36,
};

export type Download = (url: string, opts: { maxBytes: number }) => Promise<FetchedMedia>;

export interface ChunkPlan {
  chunkSize: number;
  totalChunkCount: number;
  ranges: { start: number; end: number }[];
}

/**
 * TikTok requires chunks between 5 MB and 64 MB (last chunk may absorb trailing bytes up to 128 MB),
 * with `total_chunk_count = Math.floor(video_size / chunk_size)`.
 */
export function computeChunks(videoSize: number): ChunkPlan {
  if (videoSize <= 0) throw new AppError("INVALID_INPUT", "Video file is empty");
  if (videoSize <= MAX_SINGLE_CHUNK) {
    return { chunkSize: videoSize, totalChunkCount: 1, ranges: [{ start: 0, end: videoSize - 1 }] };
  }
  const chunkSize = DEFAULT_CHUNK_SIZE;
  const totalChunkCount = Math.floor(videoSize / chunkSize);
  const ranges: { start: number; end: number }[] = [];
  for (let i = 0; i < totalChunkCount; i++) {
    const start = i * chunkSize;
    const end = i === totalChunkCount - 1 ? videoSize - 1 : start + chunkSize - 1;
    ranges.push({ start, end });
  }
  return { chunkSize, totalChunkCount, ranges };
}

function directPostInfo(draft: Draft, privacy: string) {
  const bool = (key: string) => (typeof draft.options[key] === "boolean" ? { [key]: draft.options[key] } : undefined);
  return {
    privacy_level: privacy,
    ...(draft.caption && { title: draft.caption }),
    ...bool("disable_comment"),
    ...bool("disable_duet"),
    ...bool("disable_stitch"),
  };
}

async function initUpload(
  api: TiktokApi,
  token: string,
  draft: Draft,
  videoSize: number,
  chunks: ChunkPlan,
): Promise<{ publish_id: string; upload_url: string }> {
  const sourceInfo = {
    source: "FILE_UPLOAD",
    video_size: videoSize,
    chunk_size: chunks.chunkSize,
    total_chunk_count: chunks.totalChunkCount,
  };
  if (tiktokMode(draft) === "inbox") {
    return api.initInboxVideo(token, { source_info: sourceInfo });
  }
  const creator = await api.creatorInfo(token);
  const privacy = tiktokPrivacy(draft);
  if (!creator.privacy_level_options.includes(privacy)) {
    throw new AppError(
      "PLATFORM_REJECTED",
      `TikTok account does not allow privacy "${privacy}". Allowed: ${creator.privacy_level_options.join(", ")}`,
    );
  }
  return api.initDirectVideo(token, {
    post_info: directPostInfo(draft, privacy),
    source_info: sourceInfo,
  });
}

async function waitForPublish(
  api: TiktokApi,
  token: string,
  publishId: string,
  t: PublishTuning,
): Promise<PublishResult> {
  for (let attempt = 1; attempt <= t.pollMaxAttempts; attempt++) {
    const res = await api.publishStatus(token, publishId);
    if (res.status === "PUBLISH_COMPLETE") {
      return { ok: true, postId: res.publicaly_available_post_id?.[0] ?? publishId };
    }
    if (res.status === "SEND_TO_USER_INBOX") {
      return { ok: true, postId: publishId };
    }
    if (res.status === "FAILED") {
      throw new AppError(
        "PLATFORM_REJECTED",
        `TikTok could not publish the video (${res.fail_reason ?? "unknown reason"})`,
      );
    }
    if (attempt < t.pollMaxAttempts) await t.sleep(t.pollIntervalMs);
  }
  throw new AppError(
    "NETWORK",
    `TikTok is still processing the video (publish_id ${publishId}). Check the TikTok app before retrying.`,
  );
}

async function publishPhotoPost(
  api: TiktokApi,
  token: string,
  draft: Draft,
  tuning: PublishTuning,
): Promise<PublishResult> {
  const mode = tiktokMode(draft);
  const privacy = tiktokPrivacy(draft);
  if (mode === "direct") {
    const creator = await api.creatorInfo(token);
    if (!creator.privacy_level_options.includes(privacy)) {
      throw new AppError(
        "PLATFORM_REJECTED",
        `TikTok account does not allow privacy "${privacy}". Allowed: ${creator.privacy_level_options.join(", ")}`,
      );
    }
  }
  const coverIndex = typeof draft.options["photo_cover_index"] === "number" ? draft.options["photo_cover_index"] : 0;
  const title = typeof draft.options["title"] === "string" ? draft.options["title"] : undefined;
  const body = {
    post_mode: mode === "inbox" ? "MEDIA_UPLOAD" : "DIRECT_POST",
    media_type: "PHOTO",
    post_info: {
      ...(title && { title }),
      ...(draft.caption && { description: draft.caption }),
      privacy_level: privacy,
      ...(typeof draft.options["disable_comment"] === "boolean" && {
        disable_comment: draft.options["disable_comment"],
      }),
      ...(typeof draft.options["auto_add_music"] === "boolean" && {
        auto_add_music: draft.options["auto_add_music"],
      }),
    },
    source_info: {
      source: "PULL_FROM_URL",
      photo_images: draft.media.map((m) => m.url),
      photo_cover_index: coverIndex,
    },
    ...(typeof draft.options["is_aigc"] === "boolean" && { is_aigc: draft.options["is_aigc"] }),
  };
  const init = await api.initPhotoPost(token, body);
  return waitForPublish(api, token, init.publish_id, tuning);
}

/**
 * Downloads the video, initializes Direct Post or Inbox upload, streams chunks sequentially, and polls status.
 * Photo posts use TikTok's PULL_FROM_URL `/v2/post/publish/content/init/` endpoint.
 * Binary PUT chunks are never retried automatically to avoid corrupting or duplicating uploads.
 */
export async function publishToTiktok(
  api: TiktokApi,
  token: string,
  draft: Draft,
  download: Download,
  tuning: PublishTuning = DEFAULT_TUNING,
  maxVideoBytes = MAX_VIDEO_BYTES,
): Promise<PublishResult> {
  if (draft.media.length > 0 && draft.media.every((m) => m.type === "image")) {
    return publishPhotoPost(api, token, draft, tuning);
  }
  const video = draft.media[0];
  if (draft.media.length !== 1 || video?.type !== "video")
    throw new AppError("INVALID_INPUT", "TikTok needs exactly one video");

  const file = await download(video.url, { maxBytes: maxVideoBytes });
  if (!file.contentType.startsWith("video/") && file.contentType !== "application/octet-stream") {
    throw new AppError("INVALID_INPUT", `The URL did not return a video (content type ${file.contentType})`);
  }

  const chunks = computeChunks(file.size);
  const init = await initUpload(api, token, draft, file.size, chunks);

  for (const { start, end } of chunks.ranges) {
    const slice = file.blob.slice(start, end + 1);
    const rangeHeader = `bytes ${start}-${end}/${file.size}`;
    try {
      await api.uploadChunk(init.upload_url, slice, rangeHeader, file.contentType);
    } catch (e) {
      if (e instanceof AppError && e.code === "NETWORK") {
        throw new AppError(
          "NETWORK",
          `Could not confirm whether TikTok received the video (publish_id ${init.publish_id}). Check TikTok before retrying.`,
          { cause: e },
        );
      }
      throw e;
    }
  }

  return waitForPublish(api, token, init.publish_id, tuning);
}
