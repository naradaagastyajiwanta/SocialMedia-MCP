import type { DatabaseSync } from "node:sqlite";
import { createHash, randomBytes } from "node:crypto";
import { nowSeconds } from "./db.js";

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
}

export const hashConfirmationPayload = (data: unknown): string =>
  createHash("sha256").update(canonicalJson(data)).digest("hex");

/**
 * Single-use tokens bound to the exact previewed action and payload hash.
 * Ensures public/destructive actions cannot skip preview or mutate between preview and execution.
 */
export function createConfirmationsRepo(db: DatabaseSync, now: () => number = nowSeconds) {
  return {
    issue(action: string, payload: unknown, ttlSeconds = 300): string {
      const token = randomBytes(24).toString("hex");
      const t = now();
      db.prepare("DELETE FROM confirmation_tokens WHERE expires_at < ?").run(t);
      db.prepare(
        "INSERT INTO confirmation_tokens (token, action, payload_hash, expires_at, created_at) VALUES (?,?,?,?,?)",
      ).run(token, action, hashConfirmationPayload(payload), t + ttlSeconds, t);
      return token;
    },

    /** Deletes the token and returns true only when action, payload hash, and expiry all match. */
    consume(token: string, action: string, payload: unknown): boolean {
      const row = db
        .prepare("DELETE FROM confirmation_tokens WHERE token = ? RETURNING action, payload_hash, expires_at")
        .get(token);
      if (!row) return false;
      return (
        row["action"] === action &&
        row["payload_hash"] === hashConfirmationPayload(payload) &&
        Number(row["expires_at"]) >= now()
      );
    },
  };
}
export type ConfirmationsRepo = ReturnType<typeof createConfirmationsRepo>;
