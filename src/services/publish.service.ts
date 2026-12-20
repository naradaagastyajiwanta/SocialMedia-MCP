import { AppError, toAppError } from "../core/errors.js";
import type { Logger } from "../core/logger.js";
import { resolveDraftForAccount } from "../domain/draft-resolve.js";
import type { Account, Draft, MediaItem, PublishResult } from "../domain/types.js";
import type { AdapterMap } from "../platforms/registry.js";
import type { AccountsRepo } from "../store/accounts.repo.js";
import type { AuditRepo } from "../store/audit.repo.js";
import type { ConfirmationsRepo } from "../store/confirmations.repo.js";
import type { DraftsRepo } from "../store/drafts.repo.js";
import type { TokenService } from "./token.service.js";

export interface PublishServiceDeps {
  accounts: AccountsRepo;
  drafts: DraftsRepo;
  audit: AuditRepo;
  adapters: AdapterMap;
  logger: Logger;
  tokens: TokenService;
  confirmations: ConfirmationsRepo;
}

export interface ResolvedTargetPreview {
  account: string;
  caption: string;
  options: Record<string, unknown>;
}

export interface PublishPreview {
  preview: true;
  confirmationToken: string;
  note: string;
  willPostTo: string[];
  caption: string;
  media: MediaItem[];
  options: Record<string, unknown>;
  resolvedTargets: ResolvedTargetPreview[];
}

export interface AsyncPublishAccepted {
  draftId: string;
  status: "publishing";
  async: true;
  note: string;
}

export interface PublishStatus {
  id: string;
  status: Draft["status"];
  inFlight: boolean;
  accountIds: string[];
  results: Draft["results"];
  updatedAt: number;
}

const CONFIRM_ACTION = "publish_draft";
const confirmPayload = (draft: Draft) => ({
  draftId: draft.id,
  updatedAt: draft.updatedAt,
  accountIds: draft.accountIds,
  caption: draft.caption,
  media: draft.media,
  options: draft.options,
  overrides: draft.overrides ?? {},
});

export function createPublishService({
  accounts,
  drafts,
  audit,
  adapters,
  logger,
  tokens,
  confirmations,
}: PublishServiceDeps) {
  const activeJobs = new Map<string, Promise<Draft>>();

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

  function requireConfirmation(draft: Draft, confirmationToken?: string): void {
    if (!confirmationToken || !confirmations.consume(confirmationToken, CONFIRM_ACTION, confirmPayload(draft))) {
      throw new AppError(
        "INVALID_INPUT",
        "Invalid, missing, or expired confirmation_token. Call publish_draft with confirm=false first to get a fresh preview and confirmation_token.",
      );
    }
  }

  async function publishTo(account: Account, draft: Draft): Promise<PublishResult> {
    const adapter = adapters[account.platform];
    if (!adapter) return { ok: false, error: `${account.platform} is not supported` };
    try {
      const resolved = resolveDraftForAccount(draft, account);
      const mergedDraft = {
        ...draft,
        caption: resolved.caption,
        options: { ...(account.preset?.defaultOptions ?? {}), ...resolved.options },
      };
      return await adapter.publish({
        account,
        draft: mergedDraft,
        accessToken: await tokens.freshAccessToken(account),
      });
    } catch (e) {
      const err = toAppError(e);
      if (err.code === "INTERNAL")
        logger.error("publish failed", { draftId: draft.id, platform: account.platform, error: e });
      return { ok: false, error: err.message };
    }
  }

  /** Executes a draft that has already been atomically claimed (`status = "publishing"`). */
  async function executeClaimed(draft: Draft, targets: Account[]): Promise<Draft> {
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
  }

  return {
    executeClaimed,

    /** Nothing is published. Returns a one-time confirmationToken bound to this exact draft revision. */
    preview(draftId: string): PublishPreview {
      const { draft, targets } = load(draftId);
      const confirmationToken = confirmations.issue(CONFIRM_ACTION, confirmPayload(draft));
      return {
        preview: true,
        confirmationToken,
        note: "Nothing was published. Show this preview to the user, then re-run with confirm=true and confirmation_token after they approve.",
        willPostTo: targets.map((t) => `${t.platform}/${t.handle}`),
        caption: draft.caption,
        media: draft.media,
        options: draft.options,
        resolvedTargets: targets.map((t) => {
          const resolved = resolveDraftForAccount(draft, t);
          return {
            account: `${t.platform}/${t.handle}`,
            caption: resolved.caption,
            options: resolved.options,
          };
        }),
      };
    },

    /**
     * Publishes to every account that has not succeeded yet. Accounts that already succeeded in an earlier,
     * partly failed attempt are skipped, so re-running never creates a duplicate post.
     */
    async publish(draftId: string, confirmationToken: string): Promise<Draft> {
      const { draft, targets } = load(draftId);
      requireConfirmation(draft, confirmationToken);
      if (!drafts.claimForPublishing(draft.id)) throw new AppError("CONFLICT", "Draft is already being published.");
      return executeClaimed(draft, targets);
    },

    /** Starts publishing in the background so long video polls never trigger HTTP proxy timeouts (e.g. Cloudflare 100s). */
    publishAsync(draftId: string, confirmationToken: string): AsyncPublishAccepted {
      const { draft, targets } = load(draftId);
      requireConfirmation(draft, confirmationToken);
      if (!drafts.claimForPublishing(draft.id)) throw new AppError("CONFLICT", "Draft is already being published.");
      const job = executeClaimed(draft, targets)
        .catch((e: unknown) => {
          logger.error("async publish job failed", { draftId: draft.id, error: e });
          return drafts.update(draft.id, { status: "failed" });
        })
        .finally(() => activeJobs.delete(draft.id));
      activeJobs.set(draft.id, job);
      return {
        draftId: draft.id,
        status: "publishing",
        async: true,
        note: "Publishing started in background. Call get_publish_status with draft_id to check progress.",
      };
    },

    status(draftId: string): PublishStatus {
      const draft = drafts.get(draftId);
      if (!draft) throw new AppError("NOT_FOUND", `Draft ${draftId} not found`);
      return {
        id: draft.id,
        status: draft.status,
        inFlight: activeJobs.has(draft.id),
        accountIds: draft.accountIds,
        results: draft.results,
        updatedAt: draft.updatedAt,
      };
    },

    async waitAll(): Promise<void> {
      if (activeJobs.size === 0) return;
      await Promise.allSettled([...activeJobs.values()]);
    },
  };
}
export type PublishService = ReturnType<typeof createPublishService>;
