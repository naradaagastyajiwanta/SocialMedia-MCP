import type { DraftContent } from "../../domain/types.js";

export const MAX_GRAPHEMES = 300;
export const MAX_IMAGES = 4;

const segmenter = new Intl.Segmenter("en", { granularity: "grapheme" });
export const countGraphemes = (text: string): number => [...segmenter.segment(text)].length;

export function validateBluesky(c: DraftContent): string[] {
  const problems: string[] = [];
  if (c.media.some((m) => m.type === "video" || m.type === "document")) {
    problems.push("Bluesky currently supports text, link cards, and up to 4 images (no video or PDF documents)");
  }
  if (!c.caption.trim() && c.media.length === 0 && typeof c.options["link"] !== "string") {
    problems.push("Bluesky needs text, an image, or options.link");
  }
  const len = countGraphemes(c.caption);
  if (len > MAX_GRAPHEMES) {
    problems.push(`text is ${len} graphemes, the limit is ${MAX_GRAPHEMES}`);
  }
  if (c.media.length > MAX_IMAGES) {
    problems.push(`Bluesky supports at most ${MAX_IMAGES} images per post (got ${c.media.length})`);
  }
  c.media.forEach((m, i) => {
    if (!m.url.startsWith("https://")) problems.push(`media ${i + 1}: only public https:// URLs are allowed`);
  });
  const link = c.options["link"];
  if (link !== undefined) {
    if (typeof link !== "string" || !link.startsWith("https://")) {
      problems.push("options.link must be a public https:// URL");
    } else if (c.media.length > 0) {
      problems.push("options.link cannot be combined with image attachments");
    }
  }
  const langs = c.options["langs"];
  if (langs !== undefined && (!Array.isArray(langs) || langs.some((l) => typeof l !== "string"))) {
    problems.push("options.langs must be an array of language tags (e.g. ['id', 'en'])");
  }
  return problems;
}
