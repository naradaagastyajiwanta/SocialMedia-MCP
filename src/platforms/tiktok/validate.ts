import type { DraftContent } from "../../domain/types.js";

export const MAX_CAPTION = 2200;
export const MAX_PHOTOS = 35;
export const MAX_PHOTO_TITLE = 90;
export const PRIVACY_LEVELS = [
  "SELF_ONLY",
  "PUBLIC_TO_EVERYONE",
  "MUTUAL_FOLLOW_FRIENDS",
  "FOLLOWER_OF_CREATOR",
] as const;
export type TiktokPrivacy = (typeof PRIVACY_LEVELS)[number];

export const MODES = ["direct", "inbox"] as const;
export type TiktokMode = (typeof MODES)[number];

const BOOLEAN_FLAGS = ["disable_comment", "disable_duet", "disable_stitch", "auto_add_music", "is_aigc"] as const;

export function tiktokMode(c: DraftContent): TiktokMode {
  return MODES.find((m) => m === c.options["mode"]) ?? "direct";
}

export function tiktokPrivacy(c: DraftContent): TiktokPrivacy {
  // Default to SELF_ONLY so sandbox / unaudited apps do not accidentally fail or publish publicly.
  return PRIVACY_LEVELS.find((p) => p === c.options["privacy"]) ?? "SELF_ONLY";
}

export function validateTiktok(c: DraftContent): string[] {
  const problems: string[] = [];
  if (c.media.some((m) => m.type === "document")) {
    problems.push("TikTok does not support document/PDF media");
  }
  const hasVideo = c.media.some((m) => m.type === "video");
  const hasImage = c.media.some((m) => m.type === "image");

  if (c.media.length === 0) {
    problems.push("TikTok needs exactly one video");
  } else if (hasVideo && c.media.length !== 1) {
    problems.push("TikTok needs exactly one video");
  } else if (!hasVideo && hasImage) {
    if (c.media.length > MAX_PHOTOS) {
      problems.push(`TikTok photo posts support at most ${MAX_PHOTOS} images (got ${c.media.length})`);
    }
    c.media.forEach((m, i) => {
      const pathOnly = m.url.split(/[?#]/)[0]?.toLowerCase() ?? "";
      if (pathOnly.endsWith(".png")) {
        problems.push(`media ${i + 1}: TikTok photo posts only accept JPEG or WEBP images (not PNG)`);
      }
    });
    const coverIndex = c.options["photo_cover_index"];
    if (
      coverIndex !== undefined &&
      (typeof coverIndex !== "number" ||
        !Number.isInteger(coverIndex) ||
        coverIndex < 0 ||
        coverIndex >= c.media.length)
    ) {
      problems.push(`options.photo_cover_index must be an integer between 0 and ${c.media.length - 1}`);
    }
    const title = c.options["title"];
    if (title !== undefined && (typeof title !== "string" || title.length > MAX_PHOTO_TITLE)) {
      problems.push(`options.title must be a string up to ${MAX_PHOTO_TITLE} characters`);
    }
  }

  c.media.forEach((m, i) => {
    if (!m.url.startsWith("https://")) {
      problems.push(
        c.media.length === 1 && hasVideo
          ? "the video must be a public https URL"
          : `media ${i + 1}: only public https URLs are allowed`,
      );
    }
  });
  if (c.caption.length > MAX_CAPTION)
    problems.push(`caption is ${c.caption.length} characters, the limit is ${MAX_CAPTION}`);

  const mode = c.options["mode"];
  if (mode !== undefined && !MODES.some((m) => m === mode))
    problems.push(`options.mode must be one of ${MODES.join(", ")}`);

  const privacy = c.options["privacy"];
  if (privacy !== undefined && !PRIVACY_LEVELS.some((p) => p === privacy))
    problems.push(`options.privacy must be one of ${PRIVACY_LEVELS.join(", ")}`);

  for (const flag of BOOLEAN_FLAGS) {
    const value = c.options[flag];
    if (value !== undefined && typeof value !== "boolean") problems.push(`options.${flag} must be true or false`);
  }

  return problems;
}
