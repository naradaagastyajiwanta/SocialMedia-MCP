import { AppError } from "../../core/errors.js";
import type { FetchedMedia } from "../../core/media-download.js";
import type { Account, Draft, PublishResult } from "../../domain/types.js";
import type { LinkedinApi } from "./api.js";
import { linkedinVisibility } from "./validate.js";

export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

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
  const { asset, uploadUrl } = await api.registerImageUpload(token, owner);
  await api.uploadBinary(token, uploadUrl, file.blob);
  return asset;
}

/**
 * Upload the images (nothing is public yet), then create the post once. `createPost` is never retried:
 * if its outcome is unknown the error says so instead of risking a duplicate post.
 */
export async function publishToLinkedin(
  api: LinkedinApi,
  token: string,
  account: Account,
  draft: Draft,
  download: Download,
): Promise<PublishResult> {
  if (!account.externalId) throw new AppError("INVALID_INPUT", "LinkedIn account has no member id; reconnect it");
  const author = `urn:li:person:${account.externalId}`;

  const assets: string[] = [];
  for (const item of draft.media) assets.push(await uploadImage(api, token, author, item.url, download));

  const post = {
    author,
    lifecycleState: "PUBLISHED",
    specificContent: {
      "com.linkedin.ugc.ShareContent": {
        shareCommentary: { text: draft.caption },
        shareMediaCategory: assets.length > 0 ? "IMAGE" : "NONE",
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
