import { AppError, toAppError } from "../core/errors.js";
import type { Logger } from "../core/logger.js";
import type { Account, Draft, MediaItem, PublishResult } from "../domain/types.js";
import type { AdapterMap } from "../platforms/registry.js";
import type { AccountsRepo } from "../store/accounts.repo.js";
import type { AuditRepo } from "../store/audit.repo.js";
import type { TokenService } from "./token.service.js";
import type { DraftsRepo } from "../store/drafts.repo.js";

export interface PublishServiceDeps {
  accounts: AccountsRepo;
  drafts: DraftsRepo;
  audit: AuditRepo;
  adapters: AdapterMap;
  logger: Logger;
  tokens: TokenService;
}

export interface PublishPreview {
  preview: true;
  note: string;
  willPostTo: string[];
  caption: string;
  media: MediaItem[];
  options: Record<string, unknown>;
}

export function createPublishService({ accounts, drafts, audit, adapters, logger, tokens }: PublishServiceDeps) {
  function load(draftId: string): { draft: Draft; targets: Account[] } {
    const draft = drafts.get(draftId);
    if (!draft) throw new AppError("NOT_FOUND", `Draft ${draftId} not found`);
    if (draft.status === "published") throw new AppError("CONFLICT", "Draft is already published.");
    if (draft.status === "cancelled") throw new AppError("CONFLICT", "Draft is cancelled.");
    const targets = draft.accountIds.map((id) => accounts.get(id));
    if (targets.some((t) => !t))
      throw new AppError("INVALID_INPUT", "One or more accounts of this draft no longer exist.");
    return { draft, targets: targets as Account[] };
  }

  async function publishTo(account: Account, draft: Draft): Promise<PublishResult> {
    const adapter = adapters[account.platform];
    if (!adapter) return { ok: false, error: `${account.platform} is not supported` };
    try {
      return await adapter.publish({ account, draft, accessToken: await tokens.freshAccessToken(account) });
    } catch (e) {
      const err = toAppError(e);
      if (err.code === "INTERNAL")
        logger.error("publish failed", { draftId: draft.id, platform: account.platform, error: e });
      return { ok: false, error: err.message };
    }
  }

  return {
    /** Nothing is published. The caller must show this to the user and then call `publish`. */
    preview(draftId: string): PublishPreview {
      const { draft, targets } = load(draftId);
      return {
        preview: true,
        note: "Nothing was published. Re-run with confirm=true after the user approves.",
        willPostTo: targets.map((t) => `${t.platform}/${t.handle}`),
        caption: draft.caption,
        media: draft.media,
        options: draft.options,
      };
    },

    /**
     * Publishes to every account that has not succeeded yet. Accounts that already succeeded in an earlier,
     * partly failed attempt are skipped, so re-running never creates a duplicate post.
     */
    async publish(draftId: string): Promise<Draft> {
      const { draft, targets } = load(draftId);
      if (!drafts.claimForPublishing(draft.id)) throw new AppError("CONFLICT", "Draft is already being published.");

      const results: Record<string, PublishResult> = { ...draft.results };
      for (const account of targets) {
        if (results[account.id]?.ok) continue;
        results[account.id] = await publishTo(account, draft);
        // Persist each account result immediately so a crash/OOM never loses already-published post ids.
        drafts.update(draft.id, { results });
      }

      const allOk = targets.every((t) => results[t.id]?.ok);
      const updated = drafts.update(draft.id, { status: allOk ? "published" : "failed", results });
      audit.record("publish_draft", { id: draft.id, status: updated.status, results });
      return updated;
    },
  };
}
export type PublishService = ReturnType<typeof createPublishService>;
