import type { Draft, DraftContent } from "../../domain/types.js";

export const MAX_TITLE = 100;
export const MAX_DESCRIPTION_BYTES = 5000;
export const MAX_TAGS_CHARS = 500;
export const PRIVACY = ["private", "unlisted", "public"] as const;
export type Privacy = (typeof PRIVACY)[number];

const opt = (c: DraftContent, key: string): unknown => c.options[key];

/** Title: `options.title`, else the first line of the caption. */
export function youtubeTitle(c: DraftContent): string {
  const t = opt(c, "title");
  return (typeof t === "string" ? t : (c.caption.split("\n")[0] ?? "")).trim();
}

export function youtubePrivacy(c: DraftContent): Privacy {
  const p = opt(c, "privacy");
  return PRIVACY.find((x) => x === p) ?? "private"; // the API default is PUBLIC, so we never leave it unset
}

export function validateYoutube(c: DraftContent): string[] {
  const problems: string[] = [];
  if (c.media.length !== 1 || c.media[0]?.type !== "video") problems.push("YouTube needs exactly one video");
  if (c.media[0] && !c.media[0].url.startsWith("https://")) problems.push("the video must be a public https URL");

  const title = youtubeTitle(c);
  if (!title) problems.push("a title is required (options.title, or the first line of the caption)");
  if (title.length > MAX_TITLE) problems.push(`title is ${title.length} characters, the limit is ${MAX_TITLE}`);
  if (/[<>]/.test(title)) problems.push("title must not contain < or >");
  if (Buffer.byteLength(c.caption) > MAX_DESCRIPTION_BYTES)
    problems.push(`description is over ${MAX_DESCRIPTION_BYTES} bytes`);

  const privacy = opt(c, "privacy");
  if (privacy !== undefined && !PRIVACY.some((x) => x === privacy))
    problems.push(`options.privacy must be one of ${PRIVACY.join(", ")}`);
  if (typeof opt(c, "made_for_kids") !== "boolean")
    problems.push(
      "options.made_for_kids (true or false) is required: YouTube makes you declare whether the video is made for kids",
    );

  const tags = opt(c, "tags");
  if (tags !== undefined && (!Array.isArray(tags) || tags.some((t) => typeof t !== "string")))
    problems.push("options.tags must be a list of strings");
  else if (Array.isArray(tags) && tags.join("").length > MAX_TAGS_CHARS)
    problems.push(`tags are over ${MAX_TAGS_CHARS} characters in total`);

  const thumb = opt(c, "thumbnail_url");
  if (thumb !== undefined && (typeof thumb !== "string" || !thumb.startsWith("https://"))) {
    problems.push("options.thumbnail_url must be a public https:// URL");
  }

  const playlistId = opt(c, "playlist_id");
  if (playlistId !== undefined && (typeof playlistId !== "string" || !playlistId.trim())) {
    problems.push("options.playlist_id must be a non-empty string");
  }

  const publishAt = opt(c, "publish_at");
  if (publishAt !== undefined) {
    const ms = typeof publishAt === "string" ? Date.parse(publishAt) : NaN;
    if (!Number.isFinite(ms)) problems.push("options.publish_at must be a valid ISO-8601 timestamp");
    else if (privacy !== undefined && privacy !== "private") {
      problems.push('options.publish_at requires options.privacy="private" (or omitted)');
    }
  }
  return problems;
}

/** The `video` resource sent when the upload starts. */
export function youtubeMetadata(d: Pick<Draft, "caption" | "options" | "media">) {
  const c = d as DraftContent;
  const tags = opt(c, "tags");
  const category = opt(c, "category_id");
  const publishAt = opt(c, "publish_at");
  return {
    snippet: {
      title: youtubeTitle(c),
      description: c.caption,
      categoryId: typeof category === "string" && /^\d+$/.test(category) ? category : "22",
      ...(Array.isArray(tags) && tags.length > 0 && { tags }),
    },
    status: {
      privacyStatus: typeof publishAt === "string" ? "private" : youtubePrivacy(c),
      selfDeclaredMadeForKids: opt(c, "made_for_kids") === true,
      ...(typeof publishAt === "string" && { publishAt }),
    },
  };
}
