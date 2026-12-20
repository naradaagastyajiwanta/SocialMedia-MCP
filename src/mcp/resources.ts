import { ResourceTemplate, type McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { AppContext } from "../context.js";

const PLATFORM_RULES = {
  instagram: {
    captionMaxChars: 2200,
    maxHashtags: 30,
    media: "1 image, 1 video (Reel), 1 story, or 2-10 carousel items",
    options: [
      "media_type (feed|reel|story)",
      "share_to_feed",
      "cover_url",
      "thumb_offset",
      "alt_text",
      "collaborators",
      "location_id",
      "audio_name",
    ],
  },
  facebook: {
    captionMaxChars: 63206,
    media: "text/link, 1-10 photos, or 1 video/reel",
    options: ["link", "mode (feed|reel)", "title", "share_to_feed", "scheduled_publish_time", "first_comment"],
  },
  youtube: {
    titleMaxChars: 100,
    descriptionMaxBytes: 5000,
    media: "exactly 1 video",
    options: [
      "made_for_kids (required)",
      "title",
      "privacy (private|unlisted|public)",
      "tags",
      "category_id",
      "thumbnail_url",
      "playlist_id",
      "publish_at",
    ],
  },
  linkedin: {
    captionMaxChars: 3000,
    media: "text, article card, 1-20 images, 1 video (multipart), or 1 PDF document",
    options: [
      "visibility (public|connections)",
      "article_url",
      "article_title",
      "article_description",
      "document_title",
      "alt_text",
      "alt_texts",
    ],
  },
  tiktok: {
    captionMaxChars: 2200,
    media: "1 video OR 1-35 JPEG/WEBP photos",
    options: [
      "mode (direct|inbox)",
      "privacy",
      "title",
      "photo_cover_index",
      "auto_add_music",
      "is_aigc",
      "disable_comment",
      "disable_duet",
      "disable_stitch",
    ],
  },
  threads: {
    captionMaxChars: 500,
    media: "text, 1 image, 1 video, or 2-20 carousel items",
    options: ["reply_control (everyone|accounts_you_follow|mentioned_only)", "alt_text", "link_attachment"],
  },
  bluesky: {
    captionMaxGraphemes: 300,
    media: "text, external link card, or 1-4 images",
    options: ["langs", "alt_texts", "link", "link_title", "link_description"],
  },
};

export function registerResources(server: McpServer, ctx: AppContext): void {
  server.registerResource(
    "accounts",
    "social://accounts",
    {
      title: "Connected Accounts & Token Health",
      description: "Live list of connected social media accounts and expiry status (no tokens).",
      mimeType: "application/json",
    },
    async () => ({
      contents: [
        {
          uri: "social://accounts",
          mimeType: "application/json",
          text: JSON.stringify(await ctx.healthService.tokenHealth(), null, 2),
        },
      ],
    }),
  );

  server.registerResource(
    "platform-rules",
    "social://platform-rules",
    {
      title: "Platform Validation Rules & Options",
      description: "Machine-readable limits, media formats, and supported options per platform.",
      mimeType: "application/json",
    },
    () => ({
      contents: [
        {
          uri: "social://platform-rules",
          mimeType: "application/json",
          text: JSON.stringify(PLATFORM_RULES, null, 2),
        },
      ],
    }),
  );

  server.registerResource(
    "audit-recent",
    "social://audit/recent",
    {
      title: "Recent Audit Log",
      description: "50 most recent write and security audit events (redacted).",
      mimeType: "application/json",
    },
    () => ({
      contents: [
        {
          uri: "social://audit/recent",
          mimeType: "application/json",
          text: JSON.stringify(ctx.audit.recent(50), null, 2),
        },
      ],
    }),
  );

  server.registerResource(
    "draft",
    new ResourceTemplate("social://drafts/{id}", {
      list: () => ({
        resources: ctx.drafts.list().map((d) => ({
          uri: `social://drafts/${d.id}`,
          name: `Draft ${d.id.slice(0, 8)} (${d.status})`,
          mimeType: "application/json",
        })),
      }),
    }),
    {
      title: "Draft Detail",
      description: "Read a draft record by its id.",
      mimeType: "application/json",
    },
    (uri, variables) => {
      const id = String(variables["id"] ?? "");
      const draft = ctx.draftService.get(id);
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: "application/json",
            text: JSON.stringify(draft, null, 2),
          },
        ],
      };
    },
  );
}
