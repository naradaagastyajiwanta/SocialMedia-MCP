import { AppError } from "../core/errors.js";
import type { Draft } from "../domain/types.js";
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

export function createDraftService({ accounts, drafts, audit, adapters }: DraftServiceDeps) {
  return {
    /** Validates against every target platform first, so mistakes surface before anything is public. */
    create(input: NewDraft): Draft {
      const problems: string[] = [];
      for (const id of new Set(input.accountIds)) {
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
        problems.push(...adapter.validate(input).map((p) => `${account.platform}/${account.handle}: ${p}`));
      }
      if (problems.length) throw new AppError("INVALID_INPUT", `Draft not created:\n- ${problems.join("\n- ")}`);

      const draft = drafts.create({ ...input, accountIds: [...new Set(input.accountIds)] });
      audit.record("create_draft", { id: draft.id, accounts: draft.accountIds });
      return draft;
    },
  };
}
