import { mkdtempSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { migrate } from "../../src/store/migrate.js";

const dir = (files: Record<string, string>) => {
  const d = mkdtempSync(join(tmpdir(), "mig-"));
  for (const [n, sql] of Object.entries(files)) writeFileSync(join(d, n), sql);
  return d;
};

describe("migrate", () => {
  it("applies the real migrations once and is idempotent", () => {
    const db = new DatabaseSync(":memory:");
    expect(migrate(db)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(migrate(db)).toEqual([]);
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table'")
      .all()
      .map((r) => r["name"]);
    expect(tables).toEqual(
      expect.arrayContaining([
        "accounts",
        "drafts",
        "audit_log",
        "oauth_states",
        "uploads",
        "confirmation_tokens",
        "metric_snapshots",
        "schema_migrations",
      ]),
    );
  });

  it("applies new files in numeric order and skips applied ones", () => {
    const db = new DatabaseSync(":memory:");
    const d = dir({
      "001_a.sql": "CREATE TABLE a (x);",
      "003_c.sql": "CREATE TABLE c (x);",
      "002_b.sql": "CREATE TABLE b (x);",
    });
    expect(migrate(db, d)).toEqual([1, 2, 3]);
    writeFileSync(join(d, "004_d.sql"), "CREATE TABLE d (x);");
    expect(migrate(db, d)).toEqual([4]);
  });

  it("rolls a failing migration back completely and reports the file", () => {
    const db = new DatabaseSync(":memory:");
    const d = dir({ "001_bad.sql": "CREATE TABLE ok (x); CREATE TABLE ok (x);" });
    expect(() => migrate(db, d)).toThrow(/001_bad\.sql/);
    expect(db.prepare("SELECT name FROM sqlite_master WHERE name='ok'").all()).toHaveLength(0);
    expect(db.prepare("SELECT * FROM schema_migrations").all()).toHaveLength(0);
  });

  it("ignores files that do not match the naming rule", () => {
    const db = new DatabaseSync(":memory:");
    expect(migrate(db, dir({ "notes.sql": "DROP TABLE x;", "1_bad.sql": "DROP TABLE y;" }))).toEqual([]);
  });
});
