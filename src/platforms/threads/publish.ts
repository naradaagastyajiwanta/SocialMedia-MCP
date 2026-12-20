import { AppError } from "../../core/errors.js";
import type { Draft, MediaItem, PublishResult } from "../../domain/types.js";
import type { ThreadsApi } from "./api.js";

export interface PublishTuning {
  sleep: (ms: number) => Promise<void>;
  pollIntervalMs: number;
  pollMaxAttempts: number;
}

export const DEFAULT_TUNING: PublishTuning = {
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  pollIntervalMs: 5_000,
  pollMaxAttempts: 12,
};

async function waitUntilFinished(api: ThreadsApi, token: string, containerId: string, t: PublishTuning): Promise<void> {
  for (let attempt = 1; attempt <= t.pollMaxAttempts; attempt++) {
    const { status, error_message: err } = await api.containerStatus(token, containerId);
    if (status === "FINISHED") return;
    if (status === "ERROR" || status === "EXPIRED") {
      throw new AppError("PLATFORM_REJECTED", `Threads could not process media (${status}${err ? `: ${err}` : ""})`);
    }
    if (attempt < t.pollMaxAttempts) await t.sleep(t.pollIntervalMs);
  }
  throw new AppError(
    "PLATFORM_REJECTED",
    "Threads is still processing media. Nothing was published; try again shortly.",
  );
}

function commonParams(draft: Draft): Record<string, string> {
  const replyControl = draft.options["reply_control"];
  const link = draft.options["link_attachment"];
  return {
    ...(draft.caption && { text: draft.caption }),
    ...(typeof replyControl === "string" && { reply_control: replyControl }),
    ...(typeof link === "string" && { link_attachment: link }),
  };
}

async function createChild(
  api: ThreadsApi,
  token: string,
  userId: string,
  item: MediaItem,
  altText: string | undefined,
  t: PublishTuning,
): Promise<string> {
  const params: Record<string, string> =
    item.type === "image"
      ? { media_type: "IMAGE", image_url: item.url, is_carousel_item: "true", ...(altText && { alt_text: altText }) }
      : { media_type: "VIDEO", video_url: item.url, is_carousel_item: "true" };
  const child = await api.createContainer(token, userId, params);
  await waitUntilFinished(api, token, child.id, t);
  return child.id;
}

export async function publishToThreads(
  api: ThreadsApi,
  target: { userId: string; accessToken: string },
  draft: Draft,
  t: PublishTuning,
): Promise<PublishResult> {
  const { userId, accessToken } = target;
  let containerId: string;

  if (draft.media.length === 0) {
    const c = await api.createContainer(accessToken, userId, { media_type: "TEXT", ...commonParams(draft) });
    containerId = c.id;
  } else if (draft.media.length === 1) {
    const item = draft.media[0]!;
    const altText = typeof draft.options["alt_text"] === "string" ? draft.options["alt_text"] : undefined;
    const params: Record<string, string> =
      item.type === "image"
        ? { media_type: "IMAGE", image_url: item.url, ...(altText && { alt_text: altText }), ...commonParams(draft) }
        : { media_type: "VIDEO", video_url: item.url, ...commonParams(draft) };
    const c = await api.createContainer(accessToken, userId, params);
    await waitUntilFinished(api, accessToken, c.id, t);
    containerId = c.id;
  } else {
    const alts = Array.isArray(draft.options["alt_text"]) ? draft.options["alt_text"] : undefined;
    const children: string[] = [];
    for (const [i, item] of draft.media.entries()) {
      const alt = typeof alts?.[i] === "string" ? alts[i] : undefined;
      children.push(await createChild(api, accessToken, userId, item, alt, t));
    }
    const c = await api.createContainer(accessToken, userId, {
      media_type: "CAROUSEL",
      children: children.join(","),
      ...commonParams(draft),
    });
    await waitUntilFinished(api, accessToken, c.id, t);
    containerId = c.id;
  }

  let published: { id: string };
  try {
    published = await api.publishContainer(accessToken, userId, containerId);
  } catch (e) {
    if (e instanceof AppError && e.code === "NETWORK") {
      throw new AppError(
        "NETWORK",
        `Could not confirm whether Threads published the post (container ${containerId}). Check the account before retrying.`,
        { cause: e },
      );
    }
    throw e;
  }

  const link = await api.permalink(accessToken, published.id).catch(() => undefined);
  return { ok: true, postId: published.id, ...(link?.permalink && { url: link.permalink }) };
}

export async function removeFromThreads(api: ThreadsApi, accessToken: string, mediaId: string): Promise<void> {
  await api.deleteMedia(accessToken, mediaId);
}
