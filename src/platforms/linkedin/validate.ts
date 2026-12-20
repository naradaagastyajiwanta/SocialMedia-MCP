import type { DraftContent } from "../../domain/types.js";

export const MAX_TEXT = 3000;
export const MAX_IMAGES = 20;
export const MAX_VIDEOS = 1;
export const MAX_DOCUMENTS = 1;
export const VISIBILITY = ["public", "connections"] as const;
export type Visibility = (typeof VISIBILITY)[number];

export function linkedinVisibility(c: DraftContent): Visibility {
  return VISIBILITY.find((v) => v === c.options["visibility"]) ?? "public";
}

export function validateLinkedin(c: DraftContent): string[] {
  const problems: string[] = [];
  const videos = c.media.filter((m) => m.type === "video").length;
  const documents = c.media.filter((m) => m.type === "document").length;
  const images = c.media.length - videos - documents;
  const hasArticle = typeof c.options["article_url"] === "string";

  if (!c.caption.trim() && c.media.length === 0 && !hasArticle) {
    problems.push("a LinkedIn post needs text, an article link, an image, a video, or a PDF document");
  }
  if (c.caption.length > MAX_TEXT) problems.push(`text is ${c.caption.length} characters, the limit is ${MAX_TEXT}`);
  if (videos > MAX_VIDEOS) problems.push(`a LinkedIn post can hold only ${MAX_VIDEOS} video (got ${videos})`);
  if (documents > MAX_DOCUMENTS)
    problems.push(`a LinkedIn post can hold only ${MAX_DOCUMENTS} document (got ${documents})`);
  if (videos > 0 && (images > 0 || documents > 0)) {
    problems.push("a LinkedIn post cannot mix a video with images or documents");
  }
  if (documents > 0 && images > 0) {
    problems.push("a LinkedIn post cannot mix a document with images");
  }
  if (images > MAX_IMAGES) problems.push(`at most ${MAX_IMAGES} images (got ${images})`);
  c.media.forEach((m, i) => {
    if (!m.url.startsWith("https://")) problems.push(`media ${i + 1}: only public https URLs are allowed`);
  });

  if (c.options["article_url"] !== undefined) {
    if (typeof c.options["article_url"] !== "string" || !c.options["article_url"].startsWith("https://")) {
      problems.push("options.article_url must be a public https:// URL");
    } else if (c.media.length > 0) {
      problems.push("options.article_url cannot be combined with uploaded media");
    }
  }
  if (c.options["document_title"] !== undefined && typeof c.options["document_title"] !== "string") {
    problems.push("options.document_title must be a string");
  }
  const v = c.options["visibility"];
  if (v !== undefined && !VISIBILITY.some((x) => x === v))
    problems.push(`options.visibility must be one of ${VISIBILITY.join(", ")}`);
  return problems;
}
