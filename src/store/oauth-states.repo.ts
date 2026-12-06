import type { DatabaseSync } from "node:sqlite";
import { randomBytes } from "node:crypto";
import { nowSeconds } from "./db.js";

/** One-time `state` values that tie an OAuth callback to the request that started it (CSRF protection). */
export function createOAuthStatesRepo(db: DatabaseSync) {
  return {
    create(platform: string, ttlSeconds: number): string {
      const state = randomBytes(24).toString("hex");
      const now = nowSeconds();
      db.prepare("DELETE FROM oauth_states WHERE expires_at < ?").run(now);
      db.prepare("INSERT INTO oauth_states (state, platform, expires_at, created_at) VALUES (?,?,?,?)").run(
        state,
        platform,
        now + ttlSeconds,
        now,
      );
      return state;
    },

    /** Deletes the state and reports whether it was valid for this platform. A state works exactly once. */
    consume(state: string, platform: string): boolean {
      const row = db.prepare("DELETE FROM oauth_states WHERE state = ? RETURNING platform, expires_at").get(state);
      return row !== undefined && row["platform"] === platform && Number(row["expires_at"]) >= nowSeconds();
    },
  };
}
export type OAuthStatesRepo = ReturnType<typeof createOAuthStatesRepo>;
