import { AppError } from "../core/errors.js";
import type { AccountsRepo } from "../store/accounts.repo.js";
import type { AuditRepo } from "../store/audit.repo.js";
import type { DraftsRepo } from "../store/drafts.repo.js";

export interface DisconnectPreview {
  preview: true;
  note: string;
  willDisconnect: string;
  /** Drafts that still target this account and are not published: they cannot be published afterwards. */
  unfinishedDrafts: number;
  /** Posts published through this server for this account: delete_post will no longer work for them. */
  publishedPosts: number;
}

export interface AccountServiceDeps {
  accounts: AccountsRepo;
  drafts: DraftsRepo;
  audit: AuditRepo;
}

/** Disconnecting removes the account and its tokens from this server. It does not revoke the app on the platform's side. */
export function createAccountService({ accounts, drafts, audit }: AccountServiceDeps) {
  function load(accountId: string) {
    const account = accounts.get(accountId);
    if (!account) throw new AppError("NOT_FOUND", `Account ${accountId} not found`);
    const related = drafts.listByAccount(accountId);
    if (related.some((d) => d.status === "publishing"))
      throw new AppError("CONFLICT", "A post is being published to this account right now. Try again in a minute.");
    return { account, related };
  }

  return {
    preview(accountId: string): DisconnectPreview {
      const { account, related } = load(accountId);
      return {
        preview: true,
        note:
          "Nothing was disconnected. Re-run with confirm=true after the user approves. " +
          "This deletes the stored tokens here; to also revoke access on the platform, remove the app in that platform's settings.",
        willDisconnect: `${account.platform}/${account.handle}`,
        unfinishedDrafts: related.filter((d) => d.status !== "published").length,
        publishedPosts: related.filter((d) => d.results[accountId]?.ok === true && !d.results[accountId]?.deletedAt)
          .length,
      };
    },

    remove(accountId: string): { disconnected: string } {
      const { account } = load(accountId);
      accounts.remove(account.id);
      audit.record("disconnect_account", { id: account.id, platform: account.platform, handle: account.handle });
      return { disconnected: `${account.platform}/${account.handle}` };
    },
  };
}
export type AccountService = ReturnType<typeof createAccountService>;
