import type { DatabaseSync } from "node:sqlite";
import { createHash, randomBytes } from "node:crypto";
import { nowSeconds } from "./db.js";

export interface Upload {
  id: string;
  ext: string;
  contentType: string;
  status: "pending" | "uploading" | "ready";
  size: number | null;
  createdAt: number;
  expiresAt: number;
}

const hash = (token: string): string => createHash("sha256").update(token).digest("hex");

const toUpload = (r: Record<string, string | number | null | Uint8Array | bigint>): Upload => ({
  id: String(r["id"]),
  ext: String(r["ext"]),
  contentType: String(r["content_type"]),
  status: String(r["status"]) as Upload["status"],
  size: r["size"] === null ? null : Number(r["size"]),
  createdAt: Number(r["created_at"]),
  expiresAt: Number(r["expires_at"]),
});

export function createUploadsRepo(db: DatabaseSync, now: () => number = nowSeconds) {
  return {
    /** Reserves a public id and a one-time upload token that is valid for `ttlSeconds`. */
    create(ext: string, contentType: string, ttlSeconds: number): { id: string; token: string; expiresAt: number } {
      const id = randomBytes(16).toString("hex");
      const token = randomBytes(24).toString("hex");
      const t = now();
      db.prepare(
        "INSERT INTO uploads (id, token_hash, ext, content_type, status, created_at, expires_at) VALUES (?,?,?,?,'pending',?,?)",
      ).run(id, hash(token), ext, contentType, t, t + ttlSeconds);
      return { id, token, expiresAt: t + ttlSeconds };
    },

    /** Looks up a pending, unexpired upload token without consuming it (for rendering the web upload UI). */
    getPending(token: string): Upload | undefined {
      const row = db
        .prepare("SELECT * FROM uploads WHERE token_hash=? AND status='pending' AND expires_at>?")
        .get(hash(token), now());
      return row ? toUpload(row) : undefined;
    },

    /** Atomically turns a pending, unexpired token into an upload in progress. A token works exactly once. */
    claim(token: string): Upload | undefined {
      const res = db
        .prepare("UPDATE uploads SET status='uploading' WHERE token_hash=? AND status='pending' AND expires_at>?")
        .run(hash(token), now());
      if (Number(res.changes) !== 1) return undefined;
      const row = db.prepare("SELECT * FROM uploads WHERE token_hash = ?").get(hash(token));
      return row ? toUpload(row) : undefined;
    },

    markReady(id: string, size: number, expiresAt: number): void {
      db.prepare("UPDATE uploads SET status='ready', size=?, expires_at=? WHERE id=?").run(size, expiresAt, id);
    },

    /** Extends retention of a ready upload (never shortens it) so scheduled drafts keep their media alive. */
    extendExpiry(id: string, minExpiresAt: number): boolean {
      const res = db
        .prepare("UPDATE uploads SET expires_at = MAX(expires_at, ?) WHERE id = ? AND status = 'ready'")
        .run(minExpiresAt, id);
      return Number(res.changes) === 1;
    },

    remove(id: string): void {
      db.prepare("DELETE FROM uploads WHERE id = ?").run(id);
    },

    /** A file that may be served: finished and not expired. */
    getServable(id: string): Upload | undefined {
      const row = db.prepare("SELECT * FROM uploads WHERE id=? AND status='ready' AND expires_at>?").get(id, now());
      return row ? toUpload(row) : undefined;
    },

    /** Ids currently tracked in the database, used when sweeping orphaned files on disk. */
    activeIds(): Set<string> {
      return new Set(
        db
          .prepare("SELECT id FROM uploads")
          .all()
          .map((r) => String(r["id"])),
      );
    },

    /** Atomically deletes expired rows (any status) and returns them so their files can be removed too. */
    purgeExpired(): Upload[] {
      return db.prepare("DELETE FROM uploads WHERE expires_at <= ? RETURNING *").all(now()).map(toUpload);
    },
  };
}
export type UploadsRepo = ReturnType<typeof createUploadsRepo>;
