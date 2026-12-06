import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { config } from "./config.js";
import { decrypt, encrypt } from "./crypto.js";

export const db = new DatabaseSync(config.dbPath);
db.exec(`
PRAGMA journal_mode = WAL;
CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY,
  platform TEXT NOT NULL,
  handle TEXT NOT NULL,
  external_id TEXT,
  access_token_enc TEXT,
  refresh_token_enc TEXT,
  expires_at INTEGER,
  meta TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS drafts (
  id TEXT PRIMARY KEY,
  account_ids TEXT NOT NULL,          -- JSON array
  caption TEXT NOT NULL,
  media TEXT NOT NULL DEFAULT '[]',   -- JSON array of {url,type}
  options TEXT NOT NULL DEFAULT '{}', -- per-platform extras (title, privacy, ...)
  scheduled_at INTEGER,               -- unix seconds, null = unscheduled
  status TEXT NOT NULL DEFAULT 'draft', -- draft|scheduled|publishing|published|failed|cancelled
  results TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL, action TEXT NOT NULL, detail TEXT NOT NULL
);
`);

const now = () => Math.floor(Date.now() / 1000);
export const uid = () => randomUUID();

export function audit(action: string, detail: unknown) {
  db.prepare("INSERT INTO audit_log (at, action, detail) VALUES (?, ?, ?)").run(now(), action, JSON.stringify(detail));
}

export interface Account {
  id: string; platform: string; handle: string; external_id: string | null;
  expires_at: number | null; meta: Record<string, unknown>; created_at: number;
}

const toAccount = (r: any): Account => ({
  id: r.id, platform: r.platform, handle: r.handle, external_id: r.external_id,
  expires_at: r.expires_at, meta: JSON.parse(r.meta), created_at: r.created_at,
});

export const listAccounts = (): Account[] =>
  db.prepare("SELECT * FROM accounts ORDER BY platform, handle").all().map(toAccount);

export const getAccount = (id: string): Account | undefined => {
  const r = db.prepare("SELECT * FROM accounts WHERE id = ?").get(id);
  return r ? toAccount(r) : undefined;
};

export function saveAccount(a: {
  platform: string; handle: string; externalId?: string; accessToken: string;
  refreshToken?: string; expiresAt?: number; meta?: object;
}): string {
  const id = uid();
  db.prepare(`INSERT INTO accounts (id, platform, handle, external_id, access_token_enc, refresh_token_enc, expires_at, meta, created_at)
    VALUES (?,?,?,?,?,?,?,?,?)`).run(id, a.platform, a.handle, a.externalId ?? null, encrypt(a.accessToken),
    a.refreshToken ? encrypt(a.refreshToken) : null, a.expiresAt ?? null, JSON.stringify(a.meta ?? {}), now());
  return id;
}

export function getTokens(accountId: string): { accessToken: string; refreshToken?: string } {
  const r: any = db.prepare("SELECT access_token_enc, refresh_token_enc FROM accounts WHERE id = ?").get(accountId);
  if (!r) throw new Error(`Account ${accountId} not found`);
  return { accessToken: decrypt(r.access_token_enc), refreshToken: r.refresh_token_enc ? decrypt(r.refresh_token_enc) : undefined };
}

export interface Draft {
  id: string; account_ids: string[]; caption: string; media: { url: string; type: "image" | "video" }[];
  options: Record<string, unknown>; scheduled_at: number | null; status: string;
  results: Record<string, unknown>; created_at: number; updated_at: number;
}

const toDraft = (r: any): Draft => ({
  ...r, account_ids: JSON.parse(r.account_ids), media: JSON.parse(r.media),
  options: JSON.parse(r.options), results: JSON.parse(r.results),
});

export function createDraft(d: Pick<Draft, "account_ids" | "caption" | "media" | "options">): Draft {
  const id = uid(), t = now();
  db.prepare(`INSERT INTO drafts (id, account_ids, caption, media, options, created_at, updated_at) VALUES (?,?,?,?,?,?,?)`)
    .run(id, JSON.stringify(d.account_ids), d.caption, JSON.stringify(d.media), JSON.stringify(d.options), t, t);
  return getDraft(id)!;
}

export const getDraft = (id: string): Draft | undefined => {
  const r = db.prepare("SELECT * FROM drafts WHERE id = ?").get(id);
  return r ? toDraft(r) : undefined;
};

export const listDrafts = (status?: string): Draft[] =>
  (status ? db.prepare("SELECT * FROM drafts WHERE status = ? ORDER BY created_at DESC").all(status)
           : db.prepare("SELECT * FROM drafts ORDER BY created_at DESC LIMIT 100").all()).map(toDraft);

export function updateDraft(id: string, patch: Partial<Pick<Draft, "status" | "results" | "scheduled_at" | "caption">>) {
  const cur = getDraft(id); if (!cur) throw new Error(`Draft ${id} not found`);
  const next = { ...cur, ...patch };
  db.prepare("UPDATE drafts SET status=?, results=?, scheduled_at=?, caption=?, updated_at=? WHERE id=?")
    .run(next.status, JSON.stringify(next.results), next.scheduled_at, next.caption, now(), id);
  return getDraft(id)!;
}
