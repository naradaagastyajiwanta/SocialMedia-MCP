import { AppError } from "../core/errors.js";
import type { Account } from "../domain/types.js";
import type { AdapterMap } from "../platforms/registry.js";
import type { AccountsRepo } from "../store/accounts.repo.js";
import type { AuditRepo } from "../store/audit.repo.js";
import type { ConfirmationsRepo } from "../store/confirmations.repo.js";
import type { DraftsRepo } from "../store/drafts.repo.js";
import type { TokenService } from "./token.service.js";

export interface UpdatePostInput {
  draftId?: string;
  accountId?: string;
  postId?: string;
  title?: string;
  description?: string;
  tags?: string[];
  privacy?: "private" | "unlisted" | "public";
  categoryId?: string;
  thumbnailUrl?: string;
  confirmationToken?: string;
}

export interface UpdatePostDeps {
  accounts: AccountsRepo;
  drafts: DraftsRepo;
  audit: AuditRepo;
  adapters: AdapterMap;
  tokens: TokenService;
  confirmations: ConfirmationsRepo;
}

const CONFIRM_ACTION = "update_post";

export function createUpdatePostService({ accounts, drafts, audit, adapters, tokens, confirmations }: UpdatePostDeps) {
  function resolve(input: UpdatePostInput): { account: Account; postId: string; patch: Record<string, unknown> } {
    let accountId = input.accountId;
    let postId = input.postId;

    if (input.draftId) {
      const draft = drafts.get(input.draftId);
      if (!draft) throw new AppError("NOT_FOUND", `Draft ${input.draftId} not found`);
      const published = Object.entries(draft.results).filter(([, r]) => r.ok && r.postId && !r.deletedAt);
      const target = accountId
        ? published.find(([id]) => id === accountId)
        : published.length === 1
          ? published[0]
          : undefined;
      if (!target) {
        throw new AppError(
          published.length > 1 && !accountId ? "INVALID_INPUT" : "NOT_FOUND",
          published.length > 1 && !accountId
            ? `Draft was published to multiple accounts; pass account_id (${published.map(([id]) => id).join(", ")})`
            : "No live published post found for that draft/account.",
        );
      }
      accountId = target[0];
      postId = target[1].postId;
    }

    if (!accountId || !postId) {
      throw new AppError("INVALID_INPUT", "Provide either draft_id or both account_id and post_id");
    }
    const account = accounts.get(accountId);
    if (!account) throw new AppError("NOT_FOUND", `Account ${accountId} not found`);
    if (!adapters[account.platform]?.updatePost) {
      throw new AppError("NOT_IMPLEMENTED", `Updating posts on ${account.platform} is not supported`);
    }

    const patch = {
      ...(input.title !== undefined && { title: input.title }),
      ...(input.description !== undefined && { description: input.description }),
      ...(input.tags !== undefined && { tags: input.tags }),
      ...(input.privacy !== undefined && { privacy: input.privacy }),
      ...(input.categoryId !== undefined && { categoryId: input.categoryId }),
      ...(input.thumbnailUrl !== undefined && { thumbnailUrl: input.thumbnailUrl }),
    };
    if (Object.keys(patch).length === 0) {
      throw new AppError("INVALID_INPUT", "Specify at least one field to update");
    }
    return { account, postId, patch };
  }

  return {
    preview(input: UpdatePostInput) {
      const { account, postId, patch } = resolve(input);
      const confirmationToken = confirmations.issue(CONFIRM_ACTION, { accountId: account.id, postId, patch });
      return {
        preview: true as const,
        confirmationToken,
        note: "Nothing was changed. Re-run update_post with confirm=true and confirmation_token after user approval.",
        willUpdate: { account: `${account.platform}/${account.handle}`, postId, changes: patch },
      };
    },

    async update(input: UpdatePostInput) {
      const { account, postId, patch } = resolve(input);
      if (
        !input.confirmationToken ||
        !confirmations.consume(input.confirmationToken, CONFIRM_ACTION, { accountId: account.id, postId, patch })
      ) {
        throw new AppError(
          "INVALID_INPUT",
          "Invalid, missing, or expired confirmation_token. Call update_post with confirm=false first to get a preview.",
        );
      }
      const adapter = adapters[account.platform]!;
      const res = await adapter.updatePost!({
        account,
        postId,
        accessToken: await tokens.freshAccessToken(account),
        ...patch,
      });
      audit.record("update_post", {
        accountId: account.id,
        platform: account.platform,
        postId,
        fields: Object.keys(patch),
      });
      return res;
    },
  };
}
export type UpdatePostService = ReturnType<typeof createUpdatePostService>;
