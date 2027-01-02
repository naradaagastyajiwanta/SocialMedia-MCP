import type {
  Account,
  CommentItem,
  CommentResult,
  ConnectedAccount,
  Draft,
  DraftContent,
  Insight,
  PageResult,
  PostSummary,
  ProfileStats,
  PublishResult,
  RefreshedToken,
  StoredTokens,
  VideoRetention,
} from "../domain/types.js";

export interface PublishInput {
  account: Account;
  draft: Draft;
  accessToken: string;
}

export interface UpdatePostInput {
  account: Account;
  postId: string;
  accessToken: string;
  title?: string;
  description?: string;
  tags?: string[];
  privacy?: "private" | "unlisted" | "public";
  categoryId?: string;
  thumbnailUrl?: string;
}

export interface RemoveInput {
  account: Account;
  postId: string;
  accessToken: string;
}

export interface CreateCommentInput {
  account: Account;
  postId: string;
  text: string;
  accessToken: string;
}

export interface ReplyCommentInput {
  account: Account;
  commentId: string;
  text: string;
  accessToken: string;
}

/** Optional capability: post, reply, hide, and delete comments. Calls must never auto-retry. */
export interface PlatformComments {
  /** Returns human-readable problems (empty = valid). Runs before preview and send. */
  validate(text: string): string[];
  validatePostId?(postId: string): string | undefined;
  validateCommentId?(commentId: string): string | undefined;
  createComment(input: CreateCommentInput): Promise<CommentResult>;
  replyComment(input: ReplyCommentInput): Promise<CommentResult>;
  hideComment?(input: { account: Account; commentId: string; hide: boolean; accessToken: string }): Promise<void>;
  deleteComment?(input: { account: Account; commentId: string; accessToken: string }): Promise<void>;
}

/**
 * One adapter per platform. Only `src/platforms/<name>/` may know that platform's endpoints and quirks.
 * `publish` must never retry by itself: a repeated call could create a duplicate public post.
 */
export interface PlatformAdapter {
  readonly platform: string;
  /** Returns human-readable problems (empty = fine). Runs at draft time, before anything is public. */
  validate(content: DraftContent): string[];
  publish(input: PublishInput): Promise<PublishResult>;
  /** Optional capability: update metadata/privacy/thumbnail of an existing post. */
  updatePost?(input: UpdatePostInput): Promise<{ ok: true; postId: string; url?: string }>;
  /** Optional capability: remove a post this server published. Missing = the platform cannot (or may not) delete. */
  remove?(input: RemoveInput): Promise<void>;
  readonly read?: PlatformReader;
  readonly auth?: PlatformAuth;
  readonly comments?: PlatformComments;
}

export interface ReadContext {
  account: Account;
  accessToken: string;
}

/** Optional capability: pull data from the platform. Missing = the platform cannot do it yet. */
export interface PlatformReader {
  getProfile(ctx: ReadContext): Promise<ProfileStats>;
  listPosts(ctx: ReadContext, opts: { limit: number }): Promise<PostSummary[]>;
  listPostsPage?(ctx: ReadContext, opts: { limit: number; cursor?: string }): Promise<PageResult<PostSummary>>;
  getPostInsights(ctx: ReadContext, postId: string): Promise<Insight[]>;
  getVideoRetention?(ctx: ReadContext, postId: string): Promise<VideoRetention>;
  getAccountInsights?(ctx: ReadContext, opts: { days: number }): Promise<Insight[]>;
  getPublishingLimit?(ctx: ReadContext): Promise<{ usage: number; total: number; durationSeconds: number }>;
  listComments(ctx: ReadContext, postId: string, opts: { limit: number }): Promise<CommentItem[]>;
  listCommentsPage?(
    ctx: ReadContext,
    postId: string,
    opts: { limit: number; cursor?: string },
  ): Promise<PageResult<CommentItem>>;
}

/** Optional capability: connect an account through OAuth and keep its token fresh. */
export interface PlatformAuth {
  authorizeUrl(state: string, codeChallenge?: string): string;
  completeAuthorization(code: string, codeVerifier?: string): Promise<ConnectedAccount>;
  completeAuthorizationAll?(code: string, codeVerifier?: string): Promise<ConnectedAccount[]>;
  refresh(tokens: StoredTokens): Promise<RefreshedToken>;
  /** True when the platform supports OAuth 2.1 PKCE (S256). */
  readonly usePkce?: boolean;
  /**
   * Refresh in the background when the token expires within this many seconds. Default 7 days.
   * 0 = never in the background: the token is refreshed on demand just before use (short-lived tokens).
   */
  readonly proactiveRefreshSeconds?: number;
  /** True when `refresh` only works with a stored refresh token (Google, LinkedIn). Without one the account must be reconnected. */
  readonly requiresRefreshToken?: boolean;
}
