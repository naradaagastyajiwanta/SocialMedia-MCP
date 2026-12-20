import { AppError } from "../../core/errors.js";
import type { FetchedMedia } from "../../core/media-download.js";
import type { Draft, PublishResult } from "../../domain/types.js";
import type { UpdatePostInput } from "../types.js";
import type { YoutubeApi } from "./api.js";
import { youtubeMetadata } from "./validate.js";

export const MAX_VIDEO_BYTES = 200 * 1024 * 1024;
const CHUNK_THRESHOLD_BYTES = 64 * 1024 * 1024;
const CHUNK_SIZE_BYTES = 16 * 1024 * 1024;
const MAX_THUMBNAIL_BYTES = 2 * 1024 * 1024;

export type Download = (url: string, opts: { maxBytes: number }) => Promise<FetchedMedia>;

async function uploadBlob(
  api: YoutubeApi,
  token: string,
  uploadUrl: string,
  file: FetchedMedia,
): Promise<{ id: string }> {
  if (file.size <= CHUNK_THRESHOLD_BYTES) {
    return api.sendVideo(token, uploadUrl, file.blob, file.contentType);
  }
  for (let start = 0; start < file.size; start += CHUNK_SIZE_BYTES) {
    const end = Math.min(start + CHUNK_SIZE_BYTES, file.size) - 1;
    const chunk = file.blob.slice(start, end + 1);
    const done = await api.sendVideoChunk(
      token,
      uploadUrl,
      chunk,
      `bytes ${start}-${end}/${file.size}`,
      file.contentType,
    );
    if (done) return done;
  }
  throw new AppError("NETWORK", "Could not confirm final YouTube video id after uploading all chunks.");
}

/**
 * Download (or stream locally) the video, open a resumable session, send the bytes. Nothing exists on YouTube until
 * the last step succeeds, and that step is never retried.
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
  let uploaded: { id: string };
  try {
    uploaded = await uploadBlob(api, token, uploadUrl, file);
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

  // Optional post-upload enrichments are best-effort so a thumbnail/playlist error never causes a duplicate upload.
  const thumbUrl = draft.options["thumbnail_url"];
  if (typeof thumbUrl === "string") {
    try {
      const thumb = await download(thumbUrl, { maxBytes: MAX_THUMBNAIL_BYTES });
      await api.setThumbnail(token, uploaded.id, thumb.blob, thumb.contentType);
    } catch {
      // Ignored: video itself is already live.
    }
  }
  const playlistId = draft.options["playlist_id"];
  if (typeof playlistId === "string" && playlistId.trim()) {
    await api.addToPlaylist(token, playlistId.trim(), uploaded.id).catch(() => undefined);
  }

  return { ok: true, postId: uploaded.id, url: `https://youtu.be/${uploaded.id}` };
}

export async function updateYoutubeVideo(
  api: YoutubeApi,
  input: UpdatePostInput,
  download: Download,
): Promise<{ ok: true; postId: string; url: string }> {
  if (!/^[A-Za-z0-9_-]{6,20}$/.test(input.postId)) {
    throw new AppError("INVALID_INPUT", `Not a YouTube video id: ${input.postId}`);
  }
  if (
    input.title !== undefined ||
    input.description !== undefined ||
    input.tags !== undefined ||
    input.privacy !== undefined ||
    input.categoryId !== undefined
  ) {
    const existing = (await api.videos(input.accessToken, [input.postId], "snippet,status")).items[0];
    if (!existing) throw new AppError("NOT_FOUND", `Video ${input.postId} not found`);
    const snippet = {
      title: input.title ?? existing.snippet?.title ?? "",
      description: input.description ?? existing.snippet?.description ?? "",
      categoryId: input.categoryId ?? existing.snippet?.categoryId ?? "22",
      ...(input.tags !== undefined
        ? { tags: input.tags }
        : existing.snippet?.tags
          ? { tags: existing.snippet.tags }
          : {}),
    };
    const status = {
      privacyStatus: input.privacy ?? existing.status?.privacyStatus ?? "private",
      ...(existing.status?.selfDeclaredMadeForKids !== undefined && {
        selfDeclaredMadeForKids: existing.status.selfDeclaredMadeForKids,
      }),
    };
    await api.updateVideo(input.accessToken, { id: input.postId, snippet, status });
  }
  if (input.thumbnailUrl) {
    const thumb = await download(input.thumbnailUrl, { maxBytes: MAX_THUMBNAIL_BYTES });
    await api.setThumbnail(input.accessToken, input.postId, thumb.blob, thumb.contentType);
  }
  return { ok: true, postId: input.postId, url: `https://youtu.be/${input.postId}` };
}

export async function removeFromYoutube(api: YoutubeApi, token: string, videoId: string): Promise<void> {
  if (!/^[A-Za-z0-9_-]{6,20}$/.test(videoId)) throw new AppError("INVALID_INPUT", `Not a YouTube video id: ${videoId}`);
  await api.deleteVideo(token, videoId);
}
