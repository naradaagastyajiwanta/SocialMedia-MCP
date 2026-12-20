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

    recent(limit = 50, action?: string): { at: number; action: string; detail: unknown }[] {
      const safeLimit = Math.max(1, Math.min(limit, 200));
      const rows = action
        ? db
            .prepare("SELECT at, action, detail FROM audit_log WHERE action = ? ORDER BY id DESC LIMIT ?")
            .all(action, safeLimit)
        : db.prepare("SELECT at, action, detail FROM audit_log ORDER BY id DESC LIMIT ?").all(safeLimit);
      return rows.map((r) => ({
        at: Number(r["at"]),
        action: String(r["action"]),
        detail: JSON.parse(String(r["detail"])) as unknown,
      }));
    },
  };
}
export type AuditRepo = ReturnType<typeof createAuditRepo>;
