import { AppError } from "../core/errors.js";
import type { Account, Draft, PublishResult } from "../domain/types.js";
import type { AdapterMap } from "../platforms/registry.js";
import type { AccountsRepo } from "../store/accounts.repo.js";
import type { AuditRepo } from "../store/audit.repo.js";
import type { DraftsRepo } from "../store/drafts.repo.js";
import type { TokenService } from "./token.service.js";

export interface DeleteServiceDeps {
  accounts: AccountsRepo;
  drafts: DraftsRepo;
  audit: AuditRepo;
  adapters: AdapterMap;
  tokens: TokenService;
  now?: () => number;
}

export interface DeletePreview {
  preview: true;
  note: string;
  willDelete: { account: string; postId: string; url?: string; caption: string };
}

/**
 * Removes a post that THIS server published. The post id always comes from the draft's stored result,
 * never from the caller, so only our own posts can be deleted.
 */
export function createDeleteService({
  accounts,
  drafts,
  audit,
  adapters,
  tokens,
  now = () => Math.floor(Date.now() / 1000),
}: DeleteServiceDeps) {
  function resolve(
    draftId: string,
    accountId?: string,
  ): { draft: Draft; account: Account; result: PublishResult & { postId: string } } {
    const draft = drafts.get(draftId);
    if (!draft) throw new AppError("NOT_FOUND", `Draft ${draftId} not found`);

    const published = Object.entries(draft.results).filter(([, r]) => r.ok && r.postId && !r.deletedAt);
    const target = accountId
      ? published.find(([id]) => id === accountId)
      : published.length === 1
        ? published[0]
        : undefined;
    if (!target) {
      if (!accountId && published.length > 1)
        throw new AppError(
          "INVALID_INPUT",
          `This draft was published to ${published.length} accounts; pass account_id (${published.map(([id]) => id).join(", ")})`,
        );
      const already = accountId ? draft.results[accountId]?.deletedAt : undefined;
      throw new AppError(
        already ? "CONFLICT" : "NOT_FOUND",
        already
          ? "That post was already deleted."
          : "Nothing to delete: this draft has no published post for that account.",
      );
    }
    const [id, result] = target;
    const account = accounts.get(id);
    if (!account) throw new AppError("NOT_FOUND", "The account that published this post no longer exists.");
    return { draft, account, result: result as PublishResult & { postId: string } };
  }

  return {
    /** Nothing is deleted. The caller must show this to the user and then call `remove`. */
    preview(draftId: string, accountId?: string): DeletePreview {
      const { draft, account, result } = resolve(draftId, accountId);
      return {
        preview: true,
        note: "Nothing was deleted. Re-run with confirm=true after the user approves. Deleting cannot be undone.",
        willDelete: {
          account: `${account.platform}/${account.handle}`,
          postId: result.postId,
          ...(result.url && { url: result.url }),
          caption: draft.caption,
        },
      };
    },

    async remove(draftId: string, accountId?: string): Promise<Draft> {
      const { draft, account, result } = resolve(draftId, accountId);
      const adapter = adapters[account.platform];
      if (!adapter?.remove)
        throw new AppError("NOT_IMPLEMENTED", `Deleting posts on ${account.platform} is not supported`);

      await adapter.remove({ account, postId: result.postId, accessToken: await tokens.freshAccessToken(account) });

      const updated = drafts.update(draft.id, {
        results: { ...draft.results, [account.id]: { ...result, deletedAt: now() } },
      });
      audit.record("delete_post", {
        draftId: draft.id,
        accountId: account.id,
        platform: account.platform,
        postId: result.postId,
      });
      return updated;
    },
  };
}
export type DeleteService = ReturnType<typeof createDeleteService>;
