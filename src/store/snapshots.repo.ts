import type { DatabaseSync } from "node:sqlite";
import { nowSeconds } from "./db.js";

export interface MetricSnapshot {
  id: number;
  accountId: string;
  platform: string;
  postId: string;
  draftId: string | null;
  capturedAt: number;
  postedAt: number | null;
  metrics: Record<string, number>;
}

type Row = Record<string, string | number | null | Uint8Array | bigint>;

const toSnapshot = (r: Row): MetricSnapshot => ({
  id: Number(r["id"]),
  accountId: String(r["account_id"]),
  platform: String(r["platform"]),
  postId: String(r["post_id"]),
  draftId: r["draft_id"] === null ? null : String(r["draft_id"]),
  capturedAt: Number(r["captured_at"]),
  postedAt: r["posted_at"] === null ? null : Number(r["posted_at"]),
  metrics: JSON.parse(String(r["metrics"])) as Record<string, number>,
});

export function createSnapshotsRepo(db: DatabaseSync, now: () => number = nowSeconds) {
  return {
    record(entry: {
      accountId: string;
      platform: string;
      postId: string;
      draftId?: string | null;
      postedAt?: number | null;
      metrics: Record<string, number>;
    }): MetricSnapshot {
      const capturedAt = now();
      const res = db
        .prepare(
          "INSERT INTO metric_snapshots (account_id, platform, post_id, draft_id, captured_at, posted_at, metrics) VALUES (?,?,?,?,?,?,?)",
        )
        .run(
          entry.accountId,
          entry.platform,
          entry.postId,
          entry.draftId ?? null,
          capturedAt,
          entry.postedAt ?? null,
          JSON.stringify(entry.metrics),
        );
      return {
        id: Number(res.lastInsertRowid),
        accountId: entry.accountId,
        platform: entry.platform,
        postId: entry.postId,
        draftId: entry.draftId ?? null,
        capturedAt,
        postedAt: entry.postedAt ?? null,
        metrics: entry.metrics,
      };
    },

    byPost(accountId: string, postId: string, limit = 20): MetricSnapshot[] {
      return db
        .prepare(
          "SELECT * FROM metric_snapshots WHERE account_id = ? AND post_id = ? ORDER BY captured_at DESC, id DESC LIMIT ?",
        )
        .all(accountId, postId, limit)
        .map(toSnapshot);
    },

    byDraft(draftId: string): MetricSnapshot[] {
      return db
        .prepare("SELECT * FROM metric_snapshots WHERE draft_id = ? ORDER BY captured_at DESC, id DESC")
        .all(draftId)
        .map(toSnapshot);
    },

    byAccount(accountId: string, limit = 100): MetricSnapshot[] {
      return db
        .prepare("SELECT * FROM metric_snapshots WHERE account_id = ? ORDER BY captured_at DESC, id DESC LIMIT ?")
        .all(accountId, limit)
        .map(toSnapshot);
    },
  };
}
export type SnapshotsRepo = ReturnType<typeof createSnapshotsRepo>;
