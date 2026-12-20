import type { DraftContent } from "../../domain/types.js";

export const MAX_CAPTION = 63206;
export const MAX_PHOTOS = 10;
export const VIDEO_MODES = ["feed", "reel"] as const;
export type FacebookVideoMode = (typeof VIDEO_MODES)[number];

export function facebookVideoMode(c: DraftContent): FacebookVideoMode {
  return VIDEO_MODES.find((m) => m === c.options["mode"]) ?? "feed";
}

/** Rules checked at draft time so mistakes surface before anything goes public. */
export function validateFacebook(content: DraftContent): string[] {
  const problems: string[] = [];
  const { caption, media, options } = content;

  if (!caption.trim() && media.length === 0 && typeof options["link"] !== "string") {
    problems.push("Facebook needs a caption, link, or at least one image or video");
  }
  if (caption.length > MAX_CAPTION) {
    problems.push(`caption is ${caption.length} characters, the limit is ${MAX_CAPTION}`);
  }

  if (media.some((m) => m.type === "document")) {
    problems.push("Facebook Pages does not support document/PDF media (use images or videos)");
  }
  media.forEach((m, i) => {
    if (!m.url.startsWith("https://")) problems.push(`media ${i + 1}: Facebook can only fetch public https URLs`);
  });

  const hasVideo = media.some((m) => m.type === "video");
  if (hasVideo && media.length !== 1) {
    problems.push("Facebook supports one video per post (cannot mix videos with images or attach multiple videos)");
  } else if (media.length > MAX_PHOTOS) {
    problems.push(`Facebook supports at most ${MAX_PHOTOS} images per post (got ${media.length})`);
  }

  const mode = options["mode"];
  if (mode !== undefined && !VIDEO_MODES.some((m) => m === mode)) {
    problems.push(`options.mode must be one of ${VIDEO_MODES.join(", ")}`);
  } else if (mode === "reel" && (media.length !== 1 || media[0]?.type !== "video")) {
    problems.push('options.mode="reel" requires exactly one video');
  }

  const title = options["title"];
  if (title !== undefined && typeof title !== "string") {
    problems.push("options.title must be a string");
  }

  const link = options["link"];
  if (link !== undefined) {
    if (typeof link !== "string" || (!link.startsWith("https://") && !link.startsWith("http://"))) {
      problems.push("options.link must be an http:// or https:// URL");
    } else if (media.length > 0) {
      problems.push("options.link can only be used on text posts without media");
    }
  }

  const shareToFeed = options["share_to_feed"];
  if (shareToFeed !== undefined && typeof shareToFeed !== "boolean") {
    problems.push("options.share_to_feed must be true or false");
  }

  const sched = options["scheduled_publish_time"];
  if (sched !== undefined) {
    if (typeof sched !== "number" || !Number.isInteger(sched) || sched <= 0) {
      problems.push("options.scheduled_publish_time must be a positive Unix timestamp (seconds)");
    }
  }

  const firstComment = options["first_comment"];
  if (firstComment !== undefined && (typeof firstComment !== "string" || firstComment.length > 8000)) {
    problems.push("options.first_comment must be a string up to 8000 characters");
  }

  return problems;
}
