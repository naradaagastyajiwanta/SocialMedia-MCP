import type { DatabaseSync } from "node:sqlite";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const DEFAULT_DIR = join(dirname(fileURLToPath(import.meta.url)), "migrations");
const FILE = /^(\d{3})_[a-z0-9_]+\.sql$/;

/**
 * Applies `NNN_name.sql` files in order, each in its own transaction, and records them.
 * Applied files must never be edited: add a new numbered file instead.
 * Returns the versions applied by this call.
 */
export function migrate(db: DatabaseSync, dir = DEFAULT_DIR): number[] {
  db.exec("CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL)");
  const done = new Set(
    db
      .prepare("SELECT version FROM schema_migrations")
      .all()
      .map((r) => Number(r["version"])),
  );
  const applied: number[] = [];

  const files = readdirSync(dir)
    .filter((f) => FILE.test(f))
    .sort();
  for (const file of files) {
    const version = Number(FILE.exec(file)?.[1]);
    if (done.has(version)) continue;
    db.exec("BEGIN");
    try {
      db.exec(readFileSync(join(dir, file), "utf8"));
      db.prepare("INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)").run(
        version,
        Math.floor(Date.now() / 1000),
      );
      db.exec("COMMIT");
      applied.push(version);
    } catch (e) {
      db.exec("ROLLBACK");
      throw new Error(`Migration ${file} failed: ${(e as Error).message}`, { cause: e });
    }
  }
  return applied;
}
