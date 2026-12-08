import type { DraftContent } from "../../domain/types.js";

export const MAX_CAPTION = 2200;
export const PRIVACY_LEVELS = [
  "SELF_ONLY",
  "PUBLIC_TO_EVERYONE",
  "MUTUAL_FOLLOW_FRIENDS",
  "FOLLOWER_OF_CREATOR",
] as const;
export type TiktokPrivacy = (typeof PRIVACY_LEVELS)[number];

export const MODES = ["direct", "inbox"] as const;
export type TiktokMode = (typeof MODES)[number];

const BOOLEAN_FLAGS = ["disable_comment", "disable_duet", "disable_stitch"] as const;

export function tiktokMode(c: DraftContent): TiktokMode {
  return MODES.find((m) => m === c.options["mode"]) ?? "direct";
}

export function tiktokPrivacy(c: DraftContent): TiktokPrivacy {
  // Default to SELF_ONLY so sandbox / unaudited apps do not accidentally fail or publish publicly.
  return PRIVACY_LEVELS.find((p) => p === c.options["privacy"]) ?? "SELF_ONLY";
}

export function validateTiktok(c: DraftContent): string[] {
  const problems: string[] = [];
  if (c.media.length !== 1 || c.media[0]?.type !== "video") problems.push("TikTok needs exactly one video");
  if (c.media[0] && !c.media[0].url.startsWith("https://")) problems.push("the video must be a public https URL");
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
