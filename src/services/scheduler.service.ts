import { AppError } from "../core/errors.js";
import type { Logger } from "../core/logger.js";
import type { WebhookNotifier } from "../core/webhook.js";
import type { Account, Draft } from "../domain/types.js";
import type { AccountsRepo } from "../store/accounts.repo.js";
import type { AuditRepo } from "../store/audit.repo.js";
import type { ConfirmationsRepo } from "../store/confirmations.repo.js";
import type { DraftsRepo } from "../store/drafts.repo.js";
import type { MediaService } from "./media.service.js";
import type { PublishService } from "./publish.service.js";

const MIN_LEAD_SECONDS = 60;
const MAX_LEAD_SECONDS = 365 * 86_400;
const CONFIRM_ACTION = "schedule_post";

export interface SchedulerServiceDeps {
  accounts: AccountsRepo;
  drafts: DraftsRepo;
  audit: AuditRepo;
  confirmations: ConfirmationsRepo;
  mediaService: Pick<MediaService, "retainUntil">;
  publishService: Pick<PublishService, "executeClaimed">;
  logger: Logger;
  webhook?: WebhookNotifier;
  now?: () => number;
}

export interface SchedulePreview {
  preview: true;
  confirmationToken: string;
  note: string;
  draftId: string;
  willPostTo: string[];
  scheduledAt: number;
  scheduledAtIso: string;
  timezone: string;
  localTime: string;
}

function parseScheduledAt(value: number | string, nowSec: number): number {
  let unix: number;
  if (typeof value === "number") {
    unix = Math.floor(value);
  } else {
    const parsed = Date.parse(value);
    if (!Number.isFinite(parsed)) {
      throw new AppError("INVALID_INPUT", `Invalid scheduled_at timestamp: ${value}`);
    }
    unix = Math.floor(parsed / 1000);
  }
  if (!Number.isFinite(unix) || unix < nowSec + MIN_LEAD_SECONDS) {
    throw new AppError("INVALID_INPUT", "scheduled_at must be at least 60 seconds in the future");
  }
  if (unix > nowSec + MAX_LEAD_SECONDS) {
    throw new AppError("INVALID_INPUT", "scheduled_at must be within 365 days from now");
  }
  return unix;
}

function normalizeTimezone(tz?: string): string {
  const zone = tz?.trim() || "UTC";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone }).format(new Date());
    return zone;
  } catch {
    throw new AppError("INVALID_INPUT", `Invalid IANA timezone: ${zone}`);
  }
}

function formatLocal(unix: number, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    dateStyle: "medium",
    timeStyle: "medium",
    hour12: false,
  }).format(new Date(unix * 1000));
}

export function createSchedulerService({
  accounts,
  drafts,
  audit,
  confirmations,
  mediaService,
  publishService,
  logger,
  webhook,
  now = () => Math.floor(Date.now() / 1000),
}: SchedulerServiceDeps) {
  function loadSchedulable(draftId: string): { draft: Draft; targets: Account[] } {
    const draft = drafts.get(draftId);
    if (!draft) throw new AppError("NOT_FOUND", `Draft ${draftId} not found`);
    if (draft.status !== "draft" && draft.status !== "failed" && draft.status !== "scheduled") {
      throw new AppError("CONFLICT", `Draft in status "${draft.status}" cannot be scheduled.`);
    }
    const targets = draft.accountIds.map((id) => accounts.get(id));
    if (targets.some((t) => !t)) {
      throw new AppError("INVALID_INPUT", "One or more accounts of this draft no longer exist.");
    }
    return { draft, targets: targets as Account[] };
  }

  return {
    previewSchedule(input: { draftId: string; scheduledAt: number | string; timezone?: string }): SchedulePreview {
      const { draft, targets } = loadSchedulable(input.draftId);
      const scheduledAt = parseScheduledAt(input.scheduledAt, now());
      const timezone = normalizeTimezone(input.timezone);
      const confirmationToken = confirmations.issue(CONFIRM_ACTION, {
        draftId: draft.id,
        updatedAt: draft.updatedAt,
        scheduledAt,
        timezone,
      });
      return {
        preview: true,
        confirmationToken,
        note: "Nothing was scheduled. Re-run schedule_post with confirm=true and confirmation_token after user approval.",
        draftId: draft.id,
        willPostTo: targets.map((t) => `${t.platform}/${t.handle}`),
        scheduledAt,
        scheduledAtIso: new Date(scheduledAt * 1000).toISOString(),
        timezone,
        localTime: `${formatLocal(scheduledAt, timezone)} (${timezone})`,
      };
    },

    schedule(input: {
      draftId: string;
      scheduledAt: number | string;
      timezone?: string;
      confirmationToken: string;
    }): Draft {
      const { draft } = loadSchedulable(input.draftId);
      const scheduledAt = parseScheduledAt(input.scheduledAt, now());
      const timezone = normalizeTimezone(input.timezone);
      if (
        !input.confirmationToken ||
        !confirmations.consume(input.confirmationToken, CONFIRM_ACTION, {
          draftId: draft.id,
          updatedAt: draft.updatedAt,
          scheduledAt,
          timezone,
        })
      ) {
        throw new AppError(
          "INVALID_INPUT",
          "Invalid, missing, or expired confirmation_token. Call schedule_post with confirm=false first to get a preview.",
        );
      }
      // Extend TTL of any local uploaded media so auto-purge cannot delete it before publish time.
      const extendedMedia = mediaService.retainUntil(
        draft.media.map((m) => m.url),
        scheduledAt,
      );
      const updated = drafts.update(draft.id, { status: "scheduled", scheduledAt, timezone });
      audit.record("schedule_post", { id: updated.id, scheduledAt, timezone, extendedMedia });
      return updated;
    },

    cancel(draftId: string): Draft {
      const draft = drafts.get(draftId);
      if (!draft) throw new AppError("NOT_FOUND", `Draft ${draftId} not found`);
      if (draft.status !== "scheduled") {
        throw new AppError("CONFLICT", `Draft is "${draft.status}", not "scheduled".`);
      }
      const updated = drafts.update(draft.id, { status: "draft", scheduledAt: null, timezone: null });
      audit.record("cancel_scheduled", { id: updated.id });
      return updated;
    },

    list(): Draft[] {
      return drafts.listScheduled();
    },

    async tick(nowSec = now()): Promise<{ processed: number; succeeded: number; failed: number }> {
      const due = drafts.listDueScheduled(nowSec);
      let processed = 0;
      let succeeded = 0;
      let failed = 0;
      for (const draft of due) {
        if (!drafts.claimForPublishing(draft.id)) continue;
        processed++;
        const targets = draft.accountIds.map((id) => accounts.get(id)).filter((a): a is Account => Boolean(a));
        if (targets.length !== draft.accountIds.length) {
          const updated = drafts.update(draft.id, {
            status: "failed",
            results: {
              ...draft.results,
              _scheduler: { ok: false, error: "One or more target accounts no longer exist." },
            },
          });
          failed++;
          audit.record("scheduled_publish_failed", { id: updated.id, reason: "missing_account" });
          await webhook?.send("scheduled_publish_failed", { draftId: updated.id, status: updated.status });
          continue;
        }
        try {
          const updated = await publishService.executeClaimed(draft, targets);
          if (updated.status === "published") {
            succeeded++;
            await webhook?.send("scheduled_publish_succeeded", { draftId: updated.id, results: updated.results });
          } else {
            failed++;
            await webhook?.send("scheduled_publish_failed", { draftId: updated.id, results: updated.results });
          }
        } catch (e) {
          failed++;
          logger.error("scheduled publish failed", { draftId: draft.id, error: e });
          drafts.update(draft.id, { status: "failed" });
          await webhook?.send("scheduled_publish_failed", { draftId: draft.id });
        }
      }
      return { processed, succeeded, failed };
    },
  };
}
export type SchedulerService = ReturnType<typeof createSchedulerService>;
