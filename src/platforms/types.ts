import type { Account, Draft, DraftContent, PublishResult } from "../domain/types.js";

export interface PublishInput {
  account: Account;
  draft: Draft;
  accessToken: string;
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
}
