/** Types shared by store, services and platform adapters. No logic here. */

export type MediaType = "image" | "video" | "document";

export interface MediaItem {
  url: string;
  type: MediaType;
}

export interface AccountPreset {
  brand?: string;
  timezone?: string;
  defaultOptions?: Record<string, unknown>;
  defaultCaptionSuffix?: string;
}

export interface PageResult<T> {
  items: T[];
  nextCursor?: string;
}

export interface Account {
  id: string;
  platform: string;
  handle: string;
  externalId: string | null;
  expiresAt: number | null;
  refreshExpiresAt?: number | null;
  preset?: AccountPreset;
  meta: Record<string, unknown>;
  createdAt: number;
}

export const DRAFT_STATUSES = ["draft", "scheduled", "publishing", "published", "failed", "cancelled"] as const;
export type DraftStatus = (typeof DRAFT_STATUSES)[number];

export interface PublishResult {
  ok: boolean;
  postId?: string;
  url?: string;
  error?: string;
  /** Unix seconds. Set after the post was removed from the platform through this server. */
  deletedAt?: number;
}

/** What a post looks like, independent of where it goes. Adapters validate and publish this. */
export interface DraftContent {
  caption: string;
  media: MediaItem[];
  options: Record<string, unknown>;
}

export interface PlatformOverride {
  caption?: string;
  options?: Record<string, unknown>;
}

export interface Draft extends DraftContent {
  id: string;
  accountIds: string[];
  overrides?: Record<string, PlatformOverride>;
  scheduledAt: number | null;
  timezone?: string | null;
  status: DraftStatus;
  /** Keyed by account id. */
  results: Record<string, PublishResult>;
  createdAt: number;
  updatedAt: number;
}

/** What a platform returns after a successful OAuth connection. */
export interface ConnectedAccount {
  externalId: string;
  handle: string;
  accessToken: string;
  refreshToken?: string;
  /** Unix seconds. */
  expiresAt: number | null;
  /** Unix seconds, when the platform reports refresh token lifetime (e.g. TikTok 365 days). */
  refreshExpiresAt?: number | null;
  meta: Record<string, unknown>;
}

export interface RefreshedToken {
  accessToken: string;
  /** Present only when the platform rotated it. */
  refreshToken?: string;
  expiresAt: number | null;
  refreshExpiresAt?: number | null;
}

export interface StoredTokens {
  accessToken: string;
  refreshToken?: string;
}

export interface ProfileStats {
  handle: string;
  name?: string;
  accountType?: string;
  followers?: number;
  following?: number;
  mediaCount?: number;
  totalLikes?: number;
}

export interface PostSummary {
  id: string;
  caption?: string;
  mediaType: string;
  permalink?: string;
  postedAt?: string;
  likes?: number;
  comments?: number;
  privacy?: string;
  durationSeconds?: number;
  isShort?: boolean;
}

export interface Insight {
  name: string;
  value: number;
}

export interface CommentItem {
  id: string;
  text: string;
  username?: string;
  timestamp?: string;
  replyCount?: number;
  replies?: CommentItem[];
}

export interface CommentResult {
  id: string;
}
