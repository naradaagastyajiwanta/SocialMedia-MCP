import type { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import type { Crypto } from "../core/crypto.js";
import { AppError } from "../core/errors.js";
import type { Account, AccountPreset } from "../domain/types.js";
import { nowSeconds } from "./db.js";

export interface NewAccount {
  platform: string;
  handle: string;
  externalId?: string;
  accessToken: string;
  refreshToken?: string;
  expiresAt?: number;
  refreshExpiresAt?: number | null;
  meta?: Record<string, unknown>;
}

type Row = Record<string, string | number | null | Uint8Array | bigint>;

const toAccount = (r: Row): Account => ({
  id: String(r["id"]),
  platform: String(r["platform"]),
  handle: String(r["handle"]),
  externalId: r["external_id"] === null ? null : String(r["external_id"]),
  expiresAt: r["expires_at"] === null ? null : Number(r["expires_at"]),
  refreshExpiresAt:
    r["refresh_expires_at"] === null || r["refresh_expires_at"] === undefined ? null : Number(r["refresh_expires_at"]),
  preset: JSON.parse(String(r["preset"] ?? "{}")) as AccountPreset,
  meta: JSON.parse(String(r["meta"])) as Record<string, unknown>,
  createdAt: Number(r["created_at"]),
});

/** Tokens are encrypted at rest and only leave this repo through `getAccessToken`. */
export function createAccountsRepo(db: DatabaseSync, crypto: Crypto) {
  return {
    list(): Account[] {
      return db.prepare("SELECT * FROM accounts ORDER BY platform, handle").all().map(toAccount);
    },

    /** Deletes the account and its stored tokens. Returns false when it did not exist. */
    remove(id: string): boolean {
      return Number(db.prepare("DELETE FROM accounts WHERE id = ?").run(id).changes) === 1;
    },

    get(id: string): Account | undefined {
      const r = db.prepare("SELECT * FROM accounts WHERE id = ?").get(id);
      return r ? toAccount(r) : undefined;
    },

    /** Upserts by (platform, externalId) so reconnecting an account refreshes its tokens instead of duplicating it. */
    save(a: NewAccount): string {
      const existing = a.externalId
        ? db.prepare("SELECT id FROM accounts WHERE platform = ? AND external_id = ?").get(a.platform, a.externalId)
        : undefined;
      const id = existing ? String(existing["id"]) : randomUUID();
      const access = crypto.encrypt(a.accessToken);
      const refresh = a.refreshToken ? crypto.encrypt(a.refreshToken) : null;
      if (existing) {
        db.prepare(
          "UPDATE accounts SET handle=?, access_token_enc=?, refresh_token_enc=COALESCE(?, refresh_token_enc), expires_at=?, refresh_expires_at=COALESCE(?, refresh_expires_at), meta=? WHERE id=?",
        ).run(
          a.handle,
          access,
          refresh,
          a.expiresAt ?? null,
          a.refreshExpiresAt ?? null,
          JSON.stringify(a.meta ?? {}),
          id,
        );
      } else {
        db.prepare(
          "INSERT INTO accounts (id, platform, handle, external_id, access_token_enc, refresh_token_enc, expires_at, refresh_expires_at, meta, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
        ).run(
          id,
          a.platform,
          a.handle,
          a.externalId ?? null,
          access,
          refresh,
          a.expiresAt ?? null,
          a.refreshExpiresAt ?? null,
          JSON.stringify(a.meta ?? {}),
          nowSeconds(),
        );
      }
      return id;
    },

    updatePreset(id: string, preset: AccountPreset): Account {
      const res = db.prepare("UPDATE accounts SET preset=? WHERE id=?").run(JSON.stringify(preset), id);
      if (Number(res.changes) !== 1) throw new AppError("NOT_FOUND", `Account ${id} not found`);
      return this.get(id) as Account;
    },

    /** Replaces the stored tokens after a refresh. The refresh token is kept unless the platform rotated it. */
    updateTokens(
      id: string,
      accessToken: string,
      expiresAt: number | null,
      refreshToken?: string,
      refreshExpiresAt?: number | null,
    ): void {
      db.prepare(
        "UPDATE accounts SET access_token_enc=?, expires_at=?, refresh_token_enc=COALESCE(?, refresh_token_enc), refresh_expires_at=COALESCE(?, refresh_expires_at) WHERE id=?",
      ).run(
        crypto.encrypt(accessToken),
        expiresAt,
        refreshToken ? crypto.encrypt(refreshToken) : null,
        refreshExpiresAt ?? null,
        id,
      );
    },

    getRefreshToken(id: string): string | undefined {
      const r = db.prepare("SELECT refresh_token_enc FROM accounts WHERE id = ?").get(id);
      return r?.["refresh_token_enc"] ? crypto.decrypt(String(r["refresh_token_enc"])) : undefined;
    },

    getAccessToken(id: string): string {
      const r = db.prepare("SELECT access_token_enc FROM accounts WHERE id = ?").get(id);
      if (!r) throw new AppError("NOT_FOUND", `Account ${id} not found`);
      return crypto.decrypt(String(r["access_token_enc"]));
    },

    /** Re-encrypts every account's stored tokens with the current primary key (for TOKEN_ENC_KEY rotation). */
    reencryptAll(): number {
      const rows = db.prepare("SELECT id, access_token_enc, refresh_token_enc FROM accounts").all();
      const stmt = db.prepare("UPDATE accounts SET access_token_enc=?, refresh_token_enc=? WHERE id=?");
      for (const r of rows) {
        const access = crypto.encrypt(crypto.decrypt(String(r["access_token_enc"])));
        const refresh = r["refresh_token_enc"] ? crypto.encrypt(crypto.decrypt(String(r["refresh_token_enc"]))) : null;
        stmt.run(access, refresh, String(r["id"]));
      }
      return rows.length;
    },
  };
}
export type AccountsRepo = ReturnType<typeof createAccountsRepo>;
