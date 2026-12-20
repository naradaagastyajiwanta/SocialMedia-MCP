import type { DraftContent } from "../../domain/types.js";

export const MAX_TEXT = 500;
export const MAX_CAROUSEL_ITEMS = 20;
export const REPLY_CONTROLS = ["everyone", "accounts_you_follow", "mentioned_only"] as const;

export function validateThreads(c: DraftContent): string[] {
  const problems: string[] = [];
  if (c.media.some((m) => m.type === "document")) {
    problems.push("Threads does not support document/PDF media (use text, images, or videos)");
  }
  if (!c.caption.trim() && c.media.length === 0 && typeof c.options["link_attachment"] !== "string") {
    problems.push("Threads needs text, media, or options.link_attachment");
  }
  if (c.caption.length > MAX_TEXT) {
    problems.push(`text is ${c.caption.length} characters, the limit is ${MAX_TEXT}`);
  }
  if (c.media.length > MAX_CAROUSEL_ITEMS) {
    problems.push(`Threads carousels hold at most ${MAX_CAROUSEL_ITEMS} items (got ${c.media.length})`);
  }
  c.media.forEach((m, i) => {
    if (!m.url.startsWith("https://")) problems.push(`media ${i + 1}: Threads requires public https:// URLs`);
  });
  const replyControl = c.options["reply_control"];
  if (replyControl !== undefined && !REPLY_CONTROLS.some((r) => r === replyControl)) {
    problems.push(`options.reply_control must be one of ${REPLY_CONTROLS.join(", ")}`);
  }
  const link = c.options["link_attachment"];
  if (link !== undefined && (typeof link !== "string" || !link.startsWith("https://"))) {
    problems.push("options.link_attachment must be a public https:// URL");
  }
  return problems;
}
