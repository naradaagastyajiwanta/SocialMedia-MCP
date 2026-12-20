import type { DraftContent } from "../../domain/types.js";

export const MAX_CAPTION = 2200;
export const MAX_HASHTAGS = 30;
export const MAX_CAROUSEL_ITEMS = 10;
export const MIN_CAROUSEL_ITEMS = 2;

/** Rules checked at draft time, so mistakes surface before anything is public. */
export function validateInstagram(content: DraftContent): string[] {
  const problems: string[] = [];
  const { caption, media } = content;

  if (media.length === 0) problems.push("Instagram needs at least one image or video");
  if (media.length > MAX_CAROUSEL_ITEMS)
    problems.push(`a carousel holds at most ${MAX_CAROUSEL_ITEMS} items (got ${media.length})`);
  if (caption.length > MAX_CAPTION)
    problems.push(`caption is ${caption.length} characters, the limit is ${MAX_CAPTION}`);

  const hashtags = caption.match(/#[\p{L}\p{N}_]+/gu)?.length ?? 0;
  if (hashtags > MAX_HASHTAGS) problems.push(`${hashtags} hashtags, the limit is ${MAX_HASHTAGS}`);

  const mediaType = content.options["media_type"];
  if (mediaType !== undefined && mediaType !== "story" && mediaType !== "feed" && mediaType !== "reel") {
    problems.push('options.media_type must be "feed", "reel", or "story"');
  }
  if (mediaType === "story" && media.length !== 1) {
    problems.push('options.media_type="story" requires exactly one image or video');
  }

  const coverUrl = content.options["cover_url"];
  if (coverUrl !== undefined && (typeof coverUrl !== "string" || !coverUrl.startsWith("https://"))) {
    problems.push("options.cover_url must be a public https:// URL");
  }

  const thumbOffset = content.options["thumb_offset"];
  if (
    thumbOffset !== undefined &&
    (typeof thumbOffset !== "number" || !Number.isInteger(thumbOffset) || thumbOffset < 0)
  ) {
    problems.push("options.thumb_offset must be a non-negative integer (milliseconds)");
  }

  const altText = content.options["alt_text"];
  if (
    altText !== undefined &&
    typeof altText !== "string" &&
    (!Array.isArray(altText) || altText.some((a) => typeof a !== "string"))
  ) {
    problems.push("options.alt_text must be a string or array of strings");
  }

  const collaborators = content.options["collaborators"];
  if (
    collaborators !== undefined &&
    (!Array.isArray(collaborators) || collaborators.length > 3 || collaborators.some((c) => typeof c !== "string"))
  ) {
    problems.push("options.collaborators must be an array of up to 3 usernames");
  }

  const locationId = content.options["location_id"];
  if (locationId !== undefined && typeof locationId !== "string") {
    problems.push("options.location_id must be a string");
  }

  const audioName = content.options["audio_name"];
  if (audioName !== undefined && typeof audioName !== "string") {
    problems.push("options.audio_name must be a string");
  }

  if (media.some((m) => m.type === "document")) {
    problems.push("Instagram does not support document/PDF media (use images or videos)");
  }
  media.forEach((m, i) => {
    if (!m.url.startsWith("https://")) problems.push(`media ${i + 1}: Instagram can only fetch public https URLs`);
  });
  return problems;
}
