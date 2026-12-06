// Daily SQLite backup: node scripts/backup-db.mjs [dbPath] [backupDir] [keep]
// VACUUM INTO writes a consistent copy even while the server is running (WAL mode).
// Tokens inside are AES-GCM encrypted; TOKEN_ENC_KEY must be backed up SEPARATELY, never next to this file.
import { chmodSync, existsSync, mkdirSync, readdirSync, unlinkSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";

const [dbPath = "social.db", dir = join(process.env.HOME ?? ".", "backups", "social-mcp"), keepArg = "14"] =
  process.argv.slice(2);
if (!existsSync(dbPath)) throw new Error(`Database not found: ${dbPath}`);

mkdirSync(dir, { recursive: true, mode: 0o700 });
const stamp = new Date().toISOString().slice(0, 10).replaceAll("-", ""); // YYYYMMDD (one backup per day, overwritten)
const out = join(dir, `social-${stamp}.db`);
if (existsSync(out)) unlinkSync(out);

const db = new DatabaseSync(dbPath, { readOnly: true });
db.exec(`VACUUM INTO '${out.replaceAll("'", "''")}'`);
db.close();
chmodSync(out, 0o600);

const backups = readdirSync(dir)
  .filter((f) => /^social-\d{8}\.db$/.test(f))
  .sort();
for (const old of backups.slice(0, Math.max(0, backups.length - Number(keepArg)))) unlinkSync(join(dir, old));
console.log(`backup ok: ${out} (kept ${Math.min(backups.length, Number(keepArg))})`);
