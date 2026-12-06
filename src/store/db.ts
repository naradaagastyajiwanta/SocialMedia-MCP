import { DatabaseSync } from "node:sqlite";
import { migrate } from "./migrate.js";

/** Opens the database (use ":memory:" in tests), enables WAL and foreign keys, and migrates. */
export function openDb(path: string): DatabaseSync {
  const db = new DatabaseSync(path);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
  migrate(db);
  return db;
}

export const nowSeconds = (): number => Math.floor(Date.now() / 1000);
