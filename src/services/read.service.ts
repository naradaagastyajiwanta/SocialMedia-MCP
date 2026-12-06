import { AppError } from "../core/errors.js";
import type { AdapterMap } from "../platforms/registry.js";
import type { PlatformReader, ReadContext } from "../platforms/types.js";
import type { AccountsRepo } from "../store/accounts.repo.js";

export interface ReadServiceDeps {
  accounts: AccountsRepo;
  adapters: AdapterMap;
}

export function createReadService({ accounts, adapters }: ReadServiceDeps) {
  async function withReader<T>(
    accountId: string,
    fn: (reader: PlatformReader, ctx: ReadContext) => Promise<T>,
  ): Promise<T> {
    const account = accounts.get(accountId);
    if (!account) throw new AppError("NOT_FOUND", `Account ${accountId} not found`);
    if (account.expiresAt !== null && account.expiresAt < Math.floor(Date.now() / 1000)) {
      throw new AppError("AUTH_EXPIRED", `${account.platform} ${account.handle}: token expired, reconnect the account`);
    }
    const reader = adapters[account.platform]?.read;
    if (!reader) throw new AppError("NOT_IMPLEMENTED", `Reading data from ${account.platform} is not available yet`);
    return fn(reader, { account, accessToken: accounts.getAccessToken(account.id) });
  }

  return {
    profile: (accountId: string) => withReader(accountId, (r, c) => r.getProfile(c)),
    posts: (accountId: string, limit: number) => withReader(accountId, (r, c) => r.listPosts(c, { limit })),
    insights: (accountId: string, postId: string) => withReader(accountId, (r, c) => r.getPostInsights(c, postId)),
    comments: (accountId: string, postId: string, limit: number) =>
      withReader(accountId, (r, c) => r.listComments(c, postId, { limit })),
  };
}
export type ReadService = ReturnType<typeof createReadService>;
