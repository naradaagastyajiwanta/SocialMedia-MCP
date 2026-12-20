import { isIP } from "node:net";
import { AppError } from "../core/errors.js";
import { isPublicIp } from "../core/media-download.js";
import type { Account, AccountPreset, ConnectedAccount } from "../domain/types.js";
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
  blueskyLogin?: (input: { identifier: string; appPassword: string; serviceUrl?: string }) => Promise<ConnectedAccount>;
}

const CONFIRM_ACTION = "disconnect_account";

/** Disconnecting removes the account and its tokens from this server. It does not revoke the app on the platform's side. */
export function createAccountService({ accounts, drafts, audit, confirmations, blueskyLogin }: AccountServiceDeps) {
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

    /** Connects a Bluesky account via app password. The password is never stored or logged. */
    async connectBluesky(input: { identifier: string; appPassword: string; serviceUrl?: string }): Promise<Account> {
      if (input.serviceUrl) {
        let parsed: URL;
        try {
          parsed = new URL(input.serviceUrl);
        } catch {
          throw new AppError("INVALID_INPUT", "Invalid Bluesky service_url");
        }
        if (parsed.protocol !== "https:" || parsed.username || parsed.password) {
          throw new AppError("INVALID_INPUT", "Bluesky service_url must be a public https:// URL without credentials");
        }
        const host = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
        if (
          (isIP(host) && !isPublicIp(host)) ||
          host === "localhost" ||
          host.endsWith(".local") ||
          host.endsWith(".internal")
        ) {
          throw new AppError("INVALID_INPUT", "Bluesky service_url must point to a public address");
        }
      }
      if (!blueskyLogin) {
        throw new AppError("NOT_IMPLEMENTED", "Bluesky login is not available in this context");
      }
      const connected = await blueskyLogin(input);
      const id = accounts.save({
        platform: "bluesky",
        handle: connected.handle,
        externalId: connected.externalId,
        accessToken: connected.accessToken,
        ...(connected.refreshToken && { refreshToken: connected.refreshToken }),
        ...(connected.expiresAt !== null && { expiresAt: connected.expiresAt }),
        ...(connected.refreshExpiresAt !== undefined && { refreshExpiresAt: connected.refreshExpiresAt }),
        meta: connected.meta,
      });
      audit.record("connect_account", { id, platform: "bluesky", handle: connected.handle });
      return accounts.get(id) as Account;
    },
  };
}
export type AccountService = ReturnType<typeof createAccountService>;
