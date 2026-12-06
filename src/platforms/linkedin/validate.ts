import type { DraftContent } from "../../domain/types.js";

export const MAX_TEXT = 3000;
export const MAX_IMAGES = 9;
export const MAX_VIDEOS = 1;
export const VISIBILITY = ["public", "connections"] as const;
export type Visibility = (typeof VISIBILITY)[number];

export function linkedinVisibility(c: DraftContent): Visibility {
  return VISIBILITY.find((v) => v === c.options["visibility"]) ?? "public";
}

export function validateLinkedin(c: DraftContent): string[] {
  const problems: string[] = [];
  const videos = c.media.filter((m) => m.type === "video").length;
  const images = c.media.length - videos;
  if (!c.caption.trim() && c.media.length === 0) problems.push("a LinkedIn post needs text, an image or a video");
  if (c.caption.length > MAX_TEXT) problems.push(`text is ${c.caption.length} characters, the limit is ${MAX_TEXT}`);
  if (videos > MAX_VIDEOS) problems.push(`a LinkedIn post can hold only ${MAX_VIDEOS} video (got ${videos})`);
  if (videos > 0 && images > 0) problems.push("a LinkedIn post cannot mix a video with images");
  if (images > MAX_IMAGES) problems.push(`at most ${MAX_IMAGES} images (got ${images})`);
  c.media.forEach((m, i) => {
    if (!m.url.startsWith("https://")) problems.push(`media ${i + 1}: only public https URLs are allowed`);
  });
  const v = c.options["visibility"];
  if (v !== undefined && !VISIBILITY.some((x) => x === v))
    problems.push(`options.visibility must be one of ${VISIBILITY.join(", ")}`);
  return problems;
}
