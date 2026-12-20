import type { DatabaseSync } from "node:sqlite";
import { randomBytes } from "node:crypto";
import { nowSeconds } from "./db.js";

/** One-time `state` values (plus optional PKCE code_verifier) that tie an OAuth callback to its start request. */
export function createOAuthStatesRepo(db: DatabaseSync) {
  return {
    create(platform: string, ttlSeconds: number, codeVerifier?: string): string {
      const state = randomBytes(24).toString("hex");
      const now = nowSeconds();
      db.prepare("DELETE FROM oauth_states WHERE expires_at < ?").run(now);
      db.prepare(
        "INSERT INTO oauth_states (state, platform, expires_at, created_at, code_verifier) VALUES (?,?,?,?,?)",
      ).run(state, platform, now + ttlSeconds, now, codeVerifier ?? null);
      return state;
    },

    /** Deletes the state and returns whether it was valid for this platform along with any stored PKCE verifier. */
    consumeWithVerifier(state: string, platform: string): { valid: true; codeVerifier?: string } | { valid: false } {
      const row = db
        .prepare("DELETE FROM oauth_states WHERE state = ? RETURNING platform, expires_at, code_verifier")
        .get(state);
      if (row === undefined || row["platform"] !== platform || Number(row["expires_at"]) < nowSeconds()) {
        return { valid: false };
      }
      const verifier = row["code_verifier"] === null ? undefined : String(row["code_verifier"]);
      return { valid: true, ...(verifier && { codeVerifier: verifier }) };
    },

    /** Deletes the state and reports whether it was valid for this platform. A state works exactly once. */
    consume(state: string, platform: string): boolean {
      return this.consumeWithVerifier(state, platform).valid;
    },
  };
}
export type OAuthStatesRepo = ReturnType<typeof createOAuthStatesRepo>;
