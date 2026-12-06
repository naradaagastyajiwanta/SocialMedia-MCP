/** Types shared by store, services and platform adapters. No logic here. */

export type MediaType = "image" | "video";

export interface MediaItem {
  url: string;
  type: MediaType;
}

export interface Account {
  id: string;
  platform: string;
  handle: string;
  externalId: string | null;
  expiresAt: number | null;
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
}

/** What a post looks like, independent of where it goes. Adapters validate and publish this. */
export interface DraftContent {
  caption: string;
  media: MediaItem[];
  options: Record<string, unknown>;
}

export interface Draft extends DraftContent {
  id: string;
  accountIds: string[];
  scheduledAt: number | null;
  status: DraftStatus;
  /** Keyed by account id. */
  results: Record<string, PublishResult>;
  createdAt: number;
  updatedAt: number;
}
