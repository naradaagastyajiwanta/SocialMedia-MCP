import type { DraftContent } from "../../domain/types.js";

export const MAX_TEXT = 3000;
export const MAX_IMAGES = 9;
export const VISIBILITY = ["public", "connections"] as const;
export type Visibility = (typeof VISIBILITY)[number];

export function linkedinVisibility(c: DraftContent): Visibility {
  return VISIBILITY.find((v) => v === c.options["visibility"]) ?? "public";
}

export function validateLinkedin(c: DraftContent): string[] {
  const problems: string[] = [];
  if (!c.caption.trim() && c.media.length === 0) problems.push("a LinkedIn post needs text or at least one image");
  if (c.caption.length > MAX_TEXT) problems.push(`text is ${c.caption.length} characters, the limit is ${MAX_TEXT}`);
  if (c.media.some((m) => m.type === "video"))
    problems.push("LinkedIn video is not supported yet (text and images only)");
  if (c.media.length > MAX_IMAGES) problems.push(`at most ${MAX_IMAGES} images (got ${c.media.length})`);
  c.media.forEach((m, i) => {
    if (!m.url.startsWith("https://")) problems.push(`media ${i + 1}: only public https URLs are allowed`);
  });
  const v = c.options["visibility"];
  if (v !== undefined && !VISIBILITY.some((x) => x === v))
    problems.push(`options.visibility must be one of ${VISIBILITY.join(", ")}`);
  return problems;
}
