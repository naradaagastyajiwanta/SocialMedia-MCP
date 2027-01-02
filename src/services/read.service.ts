import { AppError } from "../core/errors.js";
import type { AdapterMap } from "../platforms/registry.js";
import type { PlatformReader, ReadContext } from "../platforms/types.js";
import type { AccountsRepo } from "../store/accounts.repo.js";
import type { TokenService } from "./token.service.js";

export interface ReadServiceDeps {
  accounts: AccountsRepo;
  adapters: AdapterMap;
  tokens: TokenService;
}

export function createReadService({ accounts, adapters, tokens }: ReadServiceDeps) {
  async function withReader<T>(
    accountId: string,
    fn: (reader: PlatformReader, ctx: ReadContext) => Promise<T>,
  ): Promise<T> {
    const account = accounts.get(accountId);
    if (!account) throw new AppError("NOT_FOUND", `Account ${accountId} not found`);
    const reader = adapters[account.platform]?.read;
    if (!reader) throw new AppError("NOT_IMPLEMENTED", `Reading data from ${account.platform} is not available yet`);
    return fn(reader, { account, accessToken: await tokens.freshAccessToken(account) });
  }

  return {
    profile: (accountId: string) => withReader(accountId, (r, c) => r.getProfile(c)),
    posts: (accountId: string, limit: number) => withReader(accountId, (r, c) => r.listPosts(c, { limit })),
    postsPage: (accountId: string, opts: { limit: number; cursor?: string }) =>
      withReader(accountId, async (r, c) => {
        if (r.listPostsPage) return r.listPostsPage(c, opts);
        return { items: await r.listPosts(c, { limit: opts.limit }) };
      }),
    insights: (accountId: string, postId: string) => withReader(accountId, (r, c) => r.getPostInsights(c, postId)),
    videoRetention: (accountId: string, postId: string) =>
      withReader(accountId, (r, c) => {
        if (!r.getVideoRetention) {
          throw new AppError(
            "NOT_IMPLEMENTED",
            `Video retention analytics for ${c.account.platform} are not available`,
          );
        }
        return r.getVideoRetention(c, postId);
      }),
    accountInsights: (accountId: string, days: number) =>
      withReader(accountId, (r, c) => {
        if (!r.getAccountInsights) {
          throw new AppError("NOT_IMPLEMENTED", `Account-level insights for ${c.account.platform} are not available`);
        }
        return r.getAccountInsights(c, { days });
      }),
    comments: (accountId: string, postId: string, limit: number) =>
      withReader(accountId, (r, c) => r.listComments(c, postId, { limit })),
    commentsPage: (accountId: string, postId: string, opts: { limit: number; cursor?: string }) =>
      withReader(accountId, async (r, c) => {
        if (r.listCommentsPage) return r.listCommentsPage(c, postId, opts);
        return { items: await r.listComments(c, postId, { limit: opts.limit }) };
      }),
  };
}
export type ReadService = ReturnType<typeof createReadService>;
