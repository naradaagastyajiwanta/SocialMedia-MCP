import type { DatabaseSync } from "node:sqlite";
import { redact } from "../core/logger.js";
import { nowSeconds } from "./db.js";

export function createAuditRepo(db: DatabaseSync) {
  return {
    /** Records a write action. Secrets are redacted before they can reach the table. */
    record(action: string, detail: Record<string, unknown>): void {
      db.prepare("INSERT INTO audit_log (at, action, detail) VALUES (?, ?, ?)").run(
        nowSeconds(),
        action,
        JSON.stringify(redact(detail)),
      );
    },

    recent(limit = 50): { at: number; action: string; detail: unknown }[] {
      return db
        .prepare("SELECT at, action, detail FROM audit_log ORDER BY id DESC LIMIT ?")
        .all(limit)
        .map((r) => ({
          at: Number(r["at"]),
          action: String(r["action"]),
          detail: JSON.parse(String(r["detail"])) as unknown,
        }));
    },
  };
}
export type AuditRepo = ReturnType<typeof createAuditRepo>;
