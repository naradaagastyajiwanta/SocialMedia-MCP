import { resolveDraftForAccount } from "../domain/draft-resolve.js";
import { AppError } from "../core/errors.js";
import type { Draft, DraftContent, PlatformOverride } from "../domain/types.js";
import type { AdapterMap } from "../platforms/registry.js";
import type { AccountsRepo } from "../store/accounts.repo.js";
import type { AuditRepo } from "../store/audit.repo.js";
import type { DraftsRepo, NewDraft } from "../store/drafts.repo.js";

export interface DraftServiceDeps {
  accounts: AccountsRepo;
  drafts: DraftsRepo;
  audit: AuditRepo;
  adapters: AdapterMap;
}

export interface UpdateDraftInput {
  accountIds?: string[];
  caption?: string;
  media?: DraftContent["media"];
  options?: Record<string, unknown>;
  overrides?: Record<string, PlatformOverride>;
}

export function createDraftService({ accounts, drafts, audit, adapters }: DraftServiceDeps) {
  function validateTargets(input: NewDraft): string[] {
    const uniqueIds = [...new Set(input.accountIds)];
    const problems: string[] = [];
    for (const id of uniqueIds) {
      const account = accounts.get(id);
      if (!account) {
        problems.push(`Unknown account ${id}`);
        continue;
      }
      const adapter = adapters[account.platform];
      if (!adapter) {
        problems.push(`${account.platform} is not supported`);
        continue;
      }
      const resolved = resolveDraftForAccount(input, account);
      const mergedOptions = {
        ...(account.preset?.defaultOptions ?? {}),
        ...resolved.options,
      };
      problems.push(
        ...adapter
          .validate({ ...resolved, options: mergedOptions })
          .map((p) => `${account.platform}/${account.handle}: ${p}`),
      );
    }
    if (problems.length) throw new AppError("INVALID_INPUT", `Draft not saved:\n- ${problems.join("\n- ")}`);
    return uniqueIds;
  }

  function mustGet(draftId: string): Draft {
    const draft = drafts.get(draftId);
    if (!draft) throw new AppError("NOT_FOUND", `Draft ${draftId} not found`);
    return draft;
  }

  return {
    get: mustGet,

    /** Validates against every target platform first (with per-platform overrides applied). */
    create(input: NewDraft): Draft {
      const uniqueIds = validateTargets(input);
      const draft = drafts.create({ ...input, accountIds: uniqueIds });
      audit.record("create_draft", { id: draft.id, accounts: draft.accountIds });
      return draft;
    },

    update(draftId: string, patch: UpdateDraftInput): Draft {
      const cur = mustGet(draftId);
      if (cur.status === "publishing" || cur.status === "published" || cur.status === "cancelled") {
        throw new AppError("CONFLICT", `Draft in status "${cur.status}" cannot be edited.`);
      }
      const merged: NewDraft = {
        accountIds: patch.accountIds ?? cur.accountIds,
        caption: patch.caption ?? cur.caption,
        media: patch.media ?? cur.media,
        options: patch.options ?? cur.options,
        overrides: patch.overrides ?? cur.overrides ?? {},
      };
      const uniqueIds = validateTargets(merged);
      const updated = drafts.update(draftId, {
        accountIds: uniqueIds,
        caption: merged.caption,
        media: merged.media,
        options: merged.options,
        overrides: merged.overrides,
      });
      audit.record("update_draft", { id: updated.id, accounts: updated.accountIds });
      return updated;
    },

    cancel(draftId: string): Draft {
      const cur = mustGet(draftId);
      if (cur.status === "publishing" || cur.status === "published") {
        throw new AppError("CONFLICT", `Draft in status "${cur.status}" cannot be cancelled.`);
      }
      if (cur.status === "cancelled") return cur;
      const updated = drafts.update(draftId, { status: "cancelled", scheduledAt: null });
      audit.record("cancel_draft", { id: updated.id });
      return updated;
    },

    remove(draftId: string): { deleted: string } {
      const cur = mustGet(draftId);
      if (cur.status === "publishing" || cur.status === "published" || cur.status === "scheduled") {
        throw new AppError("CONFLICT", `Draft in status "${cur.status}" cannot be deleted. Cancel it first.`);
      }
      if (Object.values(cur.results).some((r) => r.ok)) {
        throw new AppError("CONFLICT", "Cannot delete a draft that has published post records.");
      }
      drafts.remove(cur.id);
      audit.record("delete_draft", { id: cur.id });
      return { deleted: cur.id };
    },

    duplicate(draftId: string): Draft {
      const cur = mustGet(draftId);
      const copy = drafts.create({
        accountIds: cur.accountIds,
        caption: cur.caption,
        media: cur.media,
        options: cur.options,
        overrides: cur.overrides ?? {},
      });
      audit.record("duplicate_draft", { sourceId: cur.id, id: copy.id });
      return copy;
    },
  };
}
export type DraftService = ReturnType<typeof createDraftService>;
