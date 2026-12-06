import { AppError } from "../../core/errors.js";
import type { Draft, MediaItem, PublishResult } from "../../domain/types.js";
import type { InstagramApi } from "./api.js";

export interface PublishTuning {
  sleep: (ms: number) => Promise<void>;
  /** Meta recommends polling a container once a minute, for at most 5 minutes. */
  pollIntervalMs: number;
  pollMaxAttempts: number;
  /** Images are normally ready within seconds, so they are polled much faster than videos. */
  imagePollIntervalMs: number;
  imagePollMaxAttempts: number;
}

export const DEFAULT_TUNING: PublishTuning = {
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  pollIntervalMs: 60_000,
  pollMaxAttempts: 5,
  imagePollIntervalMs: 3_000,
  imagePollMaxAttempts: 10,
};

export interface InstagramTarget {
  igId: string;
  accessToken: string;
}

/** Every container must be FINISHED before it is published or used as a carousel child ("Media ID is not available" otherwise). */
async function waitUntilFinished(
  api: InstagramApi,
  token: string,
  containerId: string,
  t: PublishTuning,
  kind: MediaItem["type"] = "video",
): Promise<void> {
  const interval = kind === "image" ? t.imagePollIntervalMs : t.pollIntervalMs;
  const maxAttempts = kind === "image" ? t.imagePollMaxAttempts : t.pollMaxAttempts;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const { status_code, status } = await api.containerStatus(token, containerId);
    if (status_code === "FINISHED") return;
    if (status_code === "ERROR" || status_code === "EXPIRED") {
      throw new AppError(
        "PLATFORM_REJECTED",
        `Instagram could not process the media (${status_code}${status ? `: ${status}` : ""})`,
      );
    }
    if (attempt < maxAttempts) await t.sleep(interval);
  }
  throw new AppError(
    "PLATFORM_REJECTED",
    "Instagram is still processing the media. Nothing was published; try again in a few minutes.",
  );
}

type Params = Record<string, string>;
const captionOf = (draft: Draft): Params => (draft.caption ? { caption: draft.caption } : {});

async function createSingle(
  api: InstagramApi,
  { igId, accessToken }: InstagramTarget,
  item: MediaItem,
  draft: Draft,
  t: PublishTuning,
) {
  if (item.type === "image") {
    const c = await api.createContainer(accessToken, igId, { image_url: item.url, ...captionOf(draft) });
    await waitUntilFinished(api, accessToken, c.id, t, "image");
    return c;
  }
  const shareToFeed = draft.options["share_to_feed"];
  const reel: Params = { media_type: "REELS", video_url: item.url, ...captionOf(draft) };
  if (typeof shareToFeed === "boolean") reel["share_to_feed"] = String(shareToFeed);
  const c = await api.createContainer(accessToken, igId, reel);
  await waitUntilFinished(api, accessToken, c.id, t);
  return c;
}

async function createCarousel(
  api: InstagramApi,
  { igId, accessToken }: InstagramTarget,
  items: MediaItem[],
  draft: Draft,
  t: PublishTuning,
) {
  const children: string[] = [];
  for (const item of items) {
    const params: Params =
      item.type === "image"
        ? { image_url: item.url, is_carousel_item: "true" }
        : { media_type: "VIDEO", video_url: item.url, is_carousel_item: "true" };
    const child = await api.createContainer(accessToken, igId, params);
    await waitUntilFinished(api, accessToken, child.id, t, item.type);
    children.push(child.id);
  }
  return api.createContainer(accessToken, igId, {
    media_type: "CAROUSEL",
    children: children.join(","),
    ...captionOf(draft),
  });
}

/**
 * Container(s) -> wait for video processing -> media_publish. Only the final media_publish makes anything public,
 * and it is called exactly once: if its outcome is unknown the error says so instead of retrying.
 */
export async function publishToInstagram(
  api: InstagramApi,
  target: InstagramTarget,
  draft: Draft,
  t: PublishTuning,
): Promise<PublishResult> {
  const [first, ...rest] = draft.media;
  if (!first) throw new AppError("INVALID_INPUT", "Instagram needs at least one image or video");

  const container =
    rest.length === 0
      ? await createSingle(api, target, first, draft, t)
      : await createCarousel(api, target, draft.media, draft, t);
  if (rest.length > 0) await waitUntilFinished(api, target.accessToken, container.id, t);

  let published;
  try {
    published = await api.publishContainer(target.accessToken, target.igId, container.id);
  } catch (e) {
    if (e instanceof AppError && e.code === "NETWORK") {
      throw new AppError(
        "NETWORK",
        `Could not confirm whether Instagram published the post (container ${container.id}). Check the account before retrying.`,
        { cause: e },
      );
    }
    throw e;
  }

  const link = await api.permalink(target.accessToken, published.id).catch(() => undefined);
  return { ok: true, postId: published.id, ...(link?.permalink && { url: link.permalink }) };
}
