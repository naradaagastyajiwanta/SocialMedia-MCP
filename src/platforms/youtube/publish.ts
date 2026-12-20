import { AppError } from "../../core/errors.js";
import type { FetchedMedia } from "../../core/media-download.js";
import type { Draft, PublishResult } from "../../domain/types.js";
import type { YoutubeApi } from "./api.js";
import { youtubeMetadata } from "./validate.js";

export const MAX_VIDEO_BYTES = 200 * 1024 * 1024;

export type Download = (url: string, opts: { maxBytes: number }) => Promise<FetchedMedia>;

/**
 * Download the video, open a resumable session, send the bytes. Nothing exists on YouTube until the last step succeeds,
 * and that step is never retried: if its outcome is unknown the error says so instead of risking a second video.
 */
export async function publishToYoutube(
  api: YoutubeApi,
  token: string,
  draft: Draft,
  download: Download,
  maxVideoBytes = MAX_VIDEO_BYTES,
): Promise<PublishResult> {
  const video = draft.media[0];
  if (draft.media.length !== 1 || video?.type !== "video")
    throw new AppError("INVALID_INPUT", "YouTube needs exactly one video");

  const file = await download(video.url, { maxBytes: maxVideoBytes });
  if (!file.contentType.startsWith("video/") && file.contentType !== "application/octet-stream") {
    throw new AppError("INVALID_INPUT", `The URL did not return a video (content type ${file.contentType})`);
  }

  const uploadUrl = await api.startUpload(token, youtubeMetadata(draft), file.size, file.contentType);
  try {
    const uploaded = await api.sendVideo(token, uploadUrl, file.blob, file.contentType);
    return { ok: true, postId: uploaded.id, url: `https://youtu.be/${uploaded.id}` };
  } catch (e) {
    if (e instanceof AppError && e.code === "NETWORK") {
      throw new AppError(
        "NETWORK",
        "Could not confirm whether YouTube received the video. Check the channel in YouTube Studio before retrying.",
        { cause: e },
      );
    }
    throw e;
  }
}

export async function removeFromYoutube(api: YoutubeApi, token: string, videoId: string): Promise<void> {
  if (!/^[A-Za-z0-9_-]{6,20}$/.test(videoId)) throw new AppError("INVALID_INPUT", `Not a YouTube video id: ${videoId}`);
  await api.deleteVideo(token, videoId);
}
