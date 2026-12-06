import type { Account, Draft } from "../db.js";

export interface PublishResult { ok: boolean; postId?: string; url?: string; error?: string }

/** One adapter per platform. Every method may throw NotImplementedError until built. */
export interface PlatformAdapter {
  platform: string;
  /** Rules checked at draft time so mistakes surface before publishing. */
  validate(draft: Draft): string[];
  publish(account: Account, draft: Draft): Promise<PublishResult>;
}

export class NotImplementedError extends Error {
  constructor(what: string) { super(`${what} is not implemented yet`); }
}
