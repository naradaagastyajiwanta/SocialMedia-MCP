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

  media.forEach((m, i) => {
    if (!m.url.startsWith("https://")) problems.push(`media ${i + 1}: Instagram can only fetch public https URLs`);
  });
  return problems;
}
