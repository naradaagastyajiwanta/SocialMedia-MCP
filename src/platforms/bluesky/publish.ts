import { AppError } from "../../core/errors.js";
import type { FetchedMedia } from "../../core/media-download.js";
import type { Account, Draft, PublishResult } from "../../domain/types.js";
import type { BlueskyApi } from "./api.js";
import { detectFacets } from "./facets.js";

export const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
export type Download = (url: string, opts: { maxBytes: number }) => Promise<FetchedMedia>;

export const serviceUrlOf = (account: Account): string | undefined =>
  typeof account.meta["serviceUrl"] === "string" ? account.meta["serviceUrl"] : undefined;

export const rkeyOfUri = (uri: string): string | undefined => uri.split("/").pop() || undefined;

export async function publishToBluesky(
  api: BlueskyApi,
  token: string,
  account: Account,
  draft: Draft,
  download: Download,
): Promise<PublishResult> {
  if (!account.externalId) throw new AppError("INVALID_INPUT", "Bluesky account has no DID; reconnect it");
  const serviceUrl = serviceUrlOf(account);
  const facets = detectFacets(draft.caption);
  const langs = Array.isArray(draft.options["langs"])
    ? draft.options["langs"].filter((l): l is string => typeof l === "string")
    : undefined;

  let embed: Record<string, unknown> | undefined;
  if (draft.media.length > 0) {
    const altTexts = Array.isArray(draft.options["alt_texts"]) ? draft.options["alt_texts"] : undefined;
    const images = [];
    for (const [i, item] of draft.media.entries()) {
      const file = await download(item.url, { maxBytes: MAX_IMAGE_BYTES });
      if (!file.contentType.startsWith("image/")) {
        throw new AppError("INVALID_INPUT", `Media ${i + 1} did not return an image (${file.contentType})`);
      }
      const blob = await api.uploadBlob(token, file.blob, file.contentType, serviceUrl);
      const alt = typeof altTexts?.[i] === "string" ? altTexts[i] : "";
      images.push({ image: blob, alt });
    }
    embed = { $type: "app.bsky.embed.images", images };
  } else if (typeof draft.options["link"] === "string") {
    embed = {
      $type: "app.bsky.embed.external",
      external: {
        uri: draft.options["link"],
        title: typeof draft.options["link_title"] === "string" ? draft.options["link_title"] : draft.options["link"],
        description: typeof draft.options["link_description"] === "string" ? draft.options["link_description"] : "",
      },
    };
  }

  const record = {
    $type: "app.bsky.feed.post",
    text: draft.caption,
    createdAt: new Date().toISOString(),
    ...(facets.length > 0 && { facets }),
    ...(langs && langs.length > 0 && { langs }),
    ...(embed && { embed }),
  };

  try {
    const created = await api.createRecord(token, account.externalId, record, serviceUrl);
    const handle = account.handle.replace(/^@/, "");
    const rkey = rkeyOfUri(created.uri);
    return {
      ok: true,
      postId: created.uri,
      ...(rkey && { url: `https://bsky.app/profile/${handle}/post/${rkey}` }),
    };
  } catch (e) {
    if (e instanceof AppError && e.code === "NETWORK") {
      throw new AppError(
        "NETWORK",
        "Could not confirm whether Bluesky published the post. Check your profile before retrying.",
        { cause: e },
      );
    }
    throw e;
  }
}

export async function removeFromBluesky(
  api: BlueskyApi,
  token: string,
  account: Account,
  postUri: string,
): Promise<void> {
  if (!account.externalId) throw new AppError("INVALID_INPUT", "Bluesky account has no DID; reconnect it");
  const rkey = rkeyOfUri(postUri);
  if (!postUri.startsWith("at://") || !rkey) throw new AppError("INVALID_INPUT", `Invalid Bluesky AT-URI: ${postUri}`);
  await api.deleteRecord(token, account.externalId, rkey, serviceUrlOf(account));
}
