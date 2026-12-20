import type { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { AppError } from "../core/errors.js";
import type { Draft, DraftContent, DraftStatus, MediaItem, PlatformOverride } from "../domain/types.js";
import { nowSeconds } from "./db.js";

export interface NewDraft extends DraftContent {
  accountIds: string[];
  overrides?: Record<string, PlatformOverride>;
}

export type DraftPatch = Partial<
  Pick<
    Draft,
    "accountIds" | "media" | "options" | "overrides" | "status" | "results" | "scheduledAt" | "timezone" | "caption"
  >
>;

type Row = Record<string, string | number | null | Uint8Array | bigint>;

const toDraft = (r: Row): Draft => ({
  id: String(r["id"]),
  accountIds: JSON.parse(String(r["account_ids"])) as string[],
  caption: String(r["caption"]),
  media: JSON.parse(String(r["media"])) as MediaItem[],
  options: JSON.parse(String(r["options"])) as Record<string, unknown>,
  overrides: JSON.parse(String(r["overrides"] ?? "{}")) as Record<string, PlatformOverride>,
  scheduledAt: r["scheduled_at"] === null ? null : Number(r["scheduled_at"]),
  timezone: r["timezone"] === null || r["timezone"] === undefined ? null : String(r["timezone"]),
  status: String(r["status"]) as DraftStatus,
  results: JSON.parse(String(r["results"])) as Draft["results"],
  createdAt: Number(r["created_at"]),
  updatedAt: Number(r["updated_at"]),
});

export function createDraftsRepo(db: DatabaseSync) {
  const find = (id: string): Draft | undefined => {
    const r = db.prepare("SELECT * FROM drafts WHERE id = ?").get(id);
    return r ? toDraft(r) : undefined;
  };

  return {
    get: find,

    create(d: NewDraft): Draft {
      const id = randomUUID();
      const t = nowSeconds();
      db.prepare(
        "INSERT INTO drafts (id, account_ids, caption, media, options, overrides, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)",
      ).run(
        id,
        JSON.stringify(d.accountIds),
        d.caption,
        JSON.stringify(d.media),
        JSON.stringify(d.options),
        JSON.stringify(d.overrides ?? {}),
        t,
        t,
      );
      return find(id) as Draft;
    },

    remove(id: string): boolean {
      return Number(db.prepare("DELETE FROM drafts WHERE id = ?").run(id).changes) === 1;
    },

    /** Drafts that target this account, whatever their status. */
    listByAccount(accountId: string): Draft[] {
      return db
        .prepare(
          "SELECT d.* FROM drafts d WHERE EXISTS (SELECT 1 FROM json_each(d.account_ids) j WHERE j.value = ?) ORDER BY d.created_at DESC",
        )
        .all(accountId)
        .map(toDraft);
    },

    list(status?: DraftStatus): Draft[] {
      const rows = status
        ? db.prepare("SELECT * FROM drafts WHERE status = ? ORDER BY created_at DESC").all(status)
        : db.prepare("SELECT * FROM drafts ORDER BY created_at DESC LIMIT 100").all();
      return rows.map(toDraft);
    },

    /** Cursor-paginated draft list (newest first). Cursor format: `<createdAt>:<id>`. */
    listPage(opts: { status?: DraftStatus; limit?: number; cursor?: string } = {}): {
      items: Draft[];
      nextCursor?: string;
    } {
      const limit = Math.max(1, Math.min(opts.limit ?? 20, 100));
      let cursorAt: number | undefined;
      let cursorId: string | undefined;
      if (opts.cursor) {
        const sep = opts.cursor.indexOf(":");
        if (sep <= 0) throw new AppError("INVALID_INPUT", "Invalid draft pagination cursor");
        cursorAt = Number(opts.cursor.slice(0, sep));
        cursorId = opts.cursor.slice(sep + 1);
        if (!Number.isFinite(cursorAt) || !cursorId)
          throw new AppError("INVALID_INPUT", "Invalid draft pagination cursor");
      }

      const conditions: string[] = [];
      const params: (string | number)[] = [];
      if (opts.status) {
        conditions.push("status = ?");
        params.push(opts.status);
      }
      if (cursorAt !== undefined && cursorId !== undefined) {
        conditions.push("(created_at < ? OR (created_at = ? AND id < ?))");
        params.push(cursorAt, cursorAt, cursorId);
      }
      const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
      params.push(limit + 1);
      const rows = db
        .prepare(`SELECT * FROM drafts ${where} ORDER BY created_at DESC, id DESC LIMIT ?`)
        .all(...params)
        .map(toDraft);
      const hasMore = rows.length > limit;
      const items = hasMore ? rows.slice(0, limit) : rows;
      const last = items[items.length - 1];
      return {
        items,
        ...(hasMore && last ? { nextCursor: `${last.createdAt}:${last.id}` } : {}),
      };
    },

    listScheduled(): Draft[] {
      return db
        .prepare("SELECT * FROM drafts WHERE status = 'scheduled' ORDER BY scheduled_at ASC, created_at ASC")
        .all()
        .map(toDraft);
    },

    listDueScheduled(nowSec: number = nowSeconds()): Draft[] {
      return db
        .prepare(
          "SELECT * FROM drafts WHERE status = 'scheduled' AND scheduled_at IS NOT NULL AND scheduled_at <= ? ORDER BY scheduled_at ASC",
        )
        .all(nowSec)
        .map(toDraft);
    },

    update(id: string, patch: DraftPatch): Draft {
      const cur = find(id);
      if (!cur) throw new AppError("NOT_FOUND", `Draft ${id} not found`);
      const next = { ...cur, ...patch };
      db.prepare(
        "UPDATE drafts SET account_ids=?, media=?, options=?, overrides=?, status=?, results=?, scheduled_at=?, timezone=?, caption=?, updated_at=? WHERE id=?",
      ).run(
        JSON.stringify(next.accountIds),
        JSON.stringify(next.media),
        JSON.stringify(next.options),
        JSON.stringify(next.overrides ?? {}),
        next.status,
        JSON.stringify(next.results),
        next.scheduledAt,
        next.timezone ?? null,
        next.caption,
        nowSeconds(),
        id,
      );
      return find(id) as Draft;
    },

    /**
     * Atomically moves a draft to `publishing` unless it is already publishing, published, or cancelled.
     * Returns false when another caller got there first, which is what prevents double posts.
     */
    claimForPublishing(id: string): boolean {
      const res = db
        .prepare(
          "UPDATE drafts SET status='publishing', updated_at=? WHERE id=? AND status NOT IN ('publishing','published','cancelled')",
        )
        .run(nowSeconds(), id);
      return Number(res.changes) === 1;
    },

    /**
     * Moves drafts stuck in `publishing` (e.g. after a crash or OOM) to `failed`,
     * preserving already-succeeded account results so retries never duplicate posts.
     */
    recoverStalePublishing(staleSeconds = 900, nowFn: () => number = nowSeconds): Draft[] {
      const cutoff = nowFn() - staleSeconds;
      const rows = db
        .prepare("SELECT * FROM drafts WHERE status = 'publishing' AND updated_at <= ?")
        .all(cutoff)
        .map(toDraft);
      const recovered: Draft[] = [];
      for (const d of rows) {
        const nextResults: Draft["results"] = { ...d.results };
        for (const accountId of d.accountIds) {
          if (!nextResults[accountId]) {
            nextResults[accountId] = {
              ok: false,
              error: "Publishing was interrupted by a server restart or timeout; check the platform before retrying.",
            };
          }
        }
        const res = db
          .prepare("UPDATE drafts SET status='failed', results=?, updated_at=? WHERE id=? AND status='publishing'")
          .run(JSON.stringify(nextResults), nowFn(), d.id);
        if (Number(res.changes) === 1) recovered.push(find(d.id) as Draft);
      }
      return recovered;
    },
  };
}
export type DraftsRepo = ReturnType<typeof createDraftsRepo>;
