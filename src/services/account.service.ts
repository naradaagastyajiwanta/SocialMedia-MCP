import { AppError } from "../core/errors.js";
import type { Account, AccountPreset } from "../domain/types.js";
import type { AccountsRepo } from "../store/accounts.repo.js";
import type { AuditRepo } from "../store/audit.repo.js";
import type { ConfirmationsRepo } from "../store/confirmations.repo.js";
import type { DraftsRepo } from "../store/drafts.repo.js";

export interface DisconnectPreview {
  preview: true;
  confirmationToken: string;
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
  confirmations: ConfirmationsRepo;
}

const CONFIRM_ACTION = "disconnect_account";

/** Disconnecting removes the account and its tokens from this server. It does not revoke the app on the platform's side. */
export function createAccountService({ accounts, drafts, audit, confirmations }: AccountServiceDeps) {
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
      const confirmationToken = confirmations.issue(CONFIRM_ACTION, { accountId: account.id });
      return {
        preview: true,
        confirmationToken,
        note:
          "Nothing was disconnected. Re-run with confirm=true and confirmation_token after the user approves. " +
          "This deletes the stored tokens here; to also revoke access on the platform, remove the app in that platform's settings.",
        willDisconnect: `${account.platform}/${account.handle}`,
        unfinishedDrafts: related.filter((d) => d.status !== "published").length,
        publishedPosts: related.filter((d) => d.results[accountId]?.ok === true && !d.results[accountId]?.deletedAt)
          .length,
      };
    },

    remove(accountId: string, confirmationToken: string): { disconnected: string } {
      const { account } = load(accountId);
      if (!confirmationToken || !confirmations.consume(confirmationToken, CONFIRM_ACTION, { accountId: account.id })) {
        throw new AppError(
          "INVALID_INPUT",
          "Invalid, missing, or expired confirmation_token. Call disconnect_account with confirm=false first to get a preview.",
        );
      }
      accounts.remove(account.id);
      audit.record("disconnect_account", { id: account.id, platform: account.platform, handle: account.handle });
      return { disconnected: `${account.platform}/${account.handle}` };
    },

    setPreset(accountId: string, preset: AccountPreset): Account {
      const existing = accounts.get(accountId);
      if (!existing) throw new AppError("NOT_FOUND", `Account ${accountId} not found`);
      if (preset.timezone) {
        try {
          new Intl.DateTimeFormat("en-US", { timeZone: preset.timezone }).format(new Date());
        } catch {
          throw new AppError("INVALID_INPUT", `Invalid IANA timezone: ${preset.timezone}`);
        }
      }
      const updated = accounts.updatePreset(accountId, preset);
      audit.record("set_account_preset", { id: accountId, platform: existing.platform, keys: Object.keys(preset) });
      return updated;
    },
  };
}
export type AccountService = ReturnType<typeof createAccountService>;
