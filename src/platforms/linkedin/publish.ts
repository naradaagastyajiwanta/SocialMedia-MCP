import { AppError } from "../../core/errors.js";
import type { FetchedMedia } from "../../core/media-download.js";
import type { Account, Draft, PublishResult } from "../../domain/types.js";
import type { LinkedinApi } from "./api.js";
import { linkedinVisibility } from "./validate.js";

export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
export const MAX_DOCUMENT_BYTES = 100 * 1024 * 1024;
export const MAX_VIDEO_BYTES = 500 * 1024 * 1024;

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
  const { image, uploadUrl } = await api.initializeImageUpload(token, owner);
  await api.uploadBinary(token, uploadUrl, file.blob, { contentType: file.contentType });
  return image;
}

async function uploadDocument(
  api: LinkedinApi,
  token: string,
  owner: string,
  url: string,
  download: Download,
): Promise<string> {
  const file = await download(url, { maxBytes: MAX_DOCUMENT_BYTES });
  if (file.contentType !== "application/pdf" && file.contentType !== "application/octet-stream") {
    throw new AppError("INVALID_INPUT", `The URL did not return a PDF document (content type ${file.contentType})`);
  }
  const { document, uploadUrl } = await api.initializeDocumentUpload(token, owner);
  await api.uploadBinary(token, uploadUrl, file.blob, { contentType: "application/pdf" });
  return document;
}

async function waitUntilVideoAvailable(
  api: LinkedinApi,
  token: string,
  videoUrn: string,
  t: PublishTuning,
): Promise<void> {
  for (let attempt = 1; attempt <= t.pollMaxAttempts; attempt++) {
    const status = await api.videoStatus(token, videoUrn);
    if (status === "AVAILABLE") return;
    if (status === "PROCESSING_FAILED") {
      throw new AppError("PLATFORM_REJECTED", "LinkedIn could not process the video (PROCESSING_FAILED)");
    }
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
  if (!file.contentType.startsWith("video/") && file.contentType !== "application/octet-stream")
    throw new AppError("INVALID_INPUT", `The URL did not return a video (content type ${file.contentType})`);
  const init = await api.initializeVideoUpload(token, owner, file.size);
  const etags: string[] = [];
  for (const instruction of init.uploadInstructions) {
    const chunk = file.blob.slice(instruction.firstByte, instruction.lastByte + 1);
    const etag = await api.uploadBinary(token, instruction.uploadUrl, chunk, {
      contentType: "application/octet-stream",
      timeoutMs: 600_000,
    });
    etags.push(etag ?? "");
  }
  await api.finalizeVideoUpload(token, init.video, init.uploadToken ?? "", etags);
  await waitUntilVideoAvailable(api, token, init.video, t);
  return init.video;
}

function buildContent(draft: Draft, uploadedUrns: string[]): Record<string, unknown> | undefined {
  const altText = typeof draft.options["alt_text"] === "string" ? draft.options["alt_text"] : undefined;
  const altTexts = Array.isArray(draft.options["alt_texts"]) ? draft.options["alt_texts"] : undefined;

  if (draft.media.some((m) => m.type === "video") && uploadedUrns[0]) {
    return { media: { id: uploadedUrns[0], ...(altText && { altText }) } };
  }
  if (draft.media.some((m) => m.type === "document") && uploadedUrns[0]) {
    const docTitle =
      typeof draft.options["document_title"] === "string" && draft.options["document_title"].trim()
        ? draft.options["document_title"].trim()
        : "Document";
    return { media: { id: uploadedUrns[0], title: docTitle } };
  }
  if (uploadedUrns.length === 1) {
    return { media: { id: uploadedUrns[0], ...(altText && { altText }) } };
  }
  if (uploadedUrns.length > 1) {
    return {
      multiImage: {
        images: uploadedUrns.map((id, i) => {
          const itemAlt = typeof altTexts?.[i] === "string" ? altTexts[i] : undefined;
          return { id, ...(itemAlt && { altText: itemAlt }) };
        }),
      },
    };
  }
  if (typeof draft.options["article_url"] === "string") {
    const articleTitle =
      typeof draft.options["article_title"] === "string"
        ? draft.options["article_title"]
        : draft.options["article_url"];
    const articleDescription =
      typeof draft.options["article_description"] === "string" ? draft.options["article_description"] : undefined;
    return {
      article: {
        source: draft.options["article_url"],
        title: articleTitle,
        ...(articleDescription && { description: articleDescription }),
      },
    };
  }
  return undefined;
}

/**
 * Publishes via LinkedIn's versioned REST API (/rest/posts).
 * Upload completes before createPost; createPost is never retried to prevent duplicate posts.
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

  const urns: string[] = [];
  for (const item of draft.media) {
    if (item.type === "video") urns.push(await uploadVideo(api, token, author, item.url, download, tuning));
    else if (item.type === "document") urns.push(await uploadDocument(api, token, author, item.url, download));
    else urns.push(await uploadImage(api, token, author, item.url, download));
  }

  const content = buildContent(draft, urns);
  const post = {
    author,
    commentary: draft.caption,
    visibility: linkedinVisibility(draft).toUpperCase(),
    distribution: {
      feedDistribution: "MAIN_FEED",
      targetEntities: [],
      thirdPartyDistributionChannels: [],
    },
    lifecycleState: "PUBLISHED",
    isReshareDisabledByAuthor: false,
    ...(content && { content }),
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
