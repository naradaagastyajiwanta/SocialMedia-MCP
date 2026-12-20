import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { createCrypto } from "../../src/core/crypto.js";
import { createAccountsRepo } from "../../src/store/accounts.repo.js";
import { createAuditRepo } from "../../src/store/audit.repo.js";
import { createDraftsRepo } from "../../src/store/drafts.repo.js";
import { migrate } from "../../src/store/migrate.js";
import { newKey } from "../helpers/context.js";

function setup() {
  const db = new DatabaseSync(":memory:");
  migrate(db);
  return {
    db,
    accounts: createAccountsRepo(db, createCrypto(newKey())),
    drafts: createDraftsRepo(db),
    audit: createAuditRepo(db),
  };
}

describe("accounts repo", () => {
  it("stores tokens encrypted and returns them only via getAccessToken", () => {
    const { db, accounts } = setup();
    const id = accounts.save({ platform: "instagram", handle: "@a", externalId: "1", accessToken: "plain-token" });
    expect(accounts.getAccessToken(id)).toBe("plain-token");
    expect(JSON.stringify(accounts.list())).not.toContain("plain-token");
    expect(JSON.stringify(db.prepare("SELECT * FROM accounts").all())).not.toContain("plain-token");
  });

  it("reconnecting the same external account updates it instead of duplicating and keeps refresh token if omitted", () => {
    const { accounts } = setup();
    const first = accounts.save({
      platform: "instagram",
      handle: "@a",
      externalId: "1",
      accessToken: "old",
      refreshToken: "keep-r",
    });
    const second = accounts.save({ platform: "instagram", handle: "@renamed", externalId: "1", accessToken: "new" });
    expect(second).toBe(first);
    expect(accounts.list()).toHaveLength(1);
    expect(accounts.get(first)?.handle).toBe("@renamed");
    expect(accounts.getAccessToken(first)).toBe("new");
    expect(accounts.getRefreshToken(first)).toBe("keep-r");
  });

  it("reencryptAll re-encrypts tokens from a previous key to the new primary key", () => {
    const db = new DatabaseSync(":memory:");
    migrate(db);
    const oldKey = newKey();
    const newK = newKey();
    const oldRepo = createAccountsRepo(db, createCrypto(oldKey));
    const id = oldRepo.save({
      platform: "youtube",
      handle: "@y",
      externalId: "1",
      accessToken: "a1",
      refreshToken: "r1",
    });

    const rotatedRepo = createAccountsRepo(db, createCrypto(newK, oldKey));
    expect(rotatedRepo.reencryptAll()).toBe(1);

    const freshRepo = createAccountsRepo(db, createCrypto(newK));
    expect(freshRepo.getAccessToken(id)).toBe("a1");
    expect(freshRepo.getRefreshToken(id)).toBe("r1");
  });

  it("raises NOT_FOUND for an unknown account token", () => {
    expect(() => setup().accounts.getAccessToken("nope")).toThrow(/not found/);
  });
});

describe("drafts repo", () => {
  const input = { accountIds: ["a"], caption: "hi", media: [], options: {} };

  it("creates, reads, filters by status and updates", () => {
    const { drafts } = setup();
    const d = drafts.create(input);
    expect(d).toMatchObject({ status: "draft", caption: "hi", accountIds: ["a"] });
    expect(drafts.list("draft")).toHaveLength(1);
    expect(drafts.list("published")).toHaveLength(0);
    expect(drafts.update(d.id, { caption: "new", status: "scheduled", scheduledAt: 5 })).toMatchObject({
      caption: "new",
      status: "scheduled",
      scheduledAt: 5,
    });
  });

  it("claimForPublishing succeeds once, then refuses (no double publish)", () => {
    const { drafts } = setup();
    const d = drafts.create(input);
    expect(drafts.claimForPublishing(d.id)).toBe(true);
    expect(drafts.claimForPublishing(d.id)).toBe(false);
  });

  it("allows claiming again after a failure so it can be retried", () => {
    const { drafts } = setup();
    const d = drafts.create(input);
    drafts.claimForPublishing(d.id);
    drafts.update(d.id, { status: "failed" });
    expect(drafts.claimForPublishing(d.id)).toBe(true);
  });

  it("never claims a published or cancelled draft", () => {
    const { drafts } = setup();
    const d = drafts.create(input);
    drafts.update(d.id, { status: "published" });
    expect(drafts.claimForPublishing(d.id)).toBe(false);
    const c = drafts.create(input);
    drafts.update(c.id, { status: "cancelled" });
    expect(drafts.claimForPublishing(c.id)).toBe(false);
  });

  it("recovers stale publishing drafts while preserving already-succeeded results", () => {
    const { db, drafts } = setup();
    const d = drafts.create({ accountIds: ["a", "b"], caption: "hi", media: [], options: {} });
    drafts.claimForPublishing(d.id);
    drafts.update(d.id, { results: { a: { ok: true, postId: "p1" } } });
    db.prepare("UPDATE drafts SET updated_at = ? WHERE id = ?").run(100, d.id);

    const recovered = drafts.recoverStalePublishing(60, () => 200);
    expect(recovered).toHaveLength(1);
    expect(recovered[0]?.status).toBe("failed");
    expect(recovered[0]?.results["a"]).toEqual({ ok: true, postId: "p1" });
    expect(recovered[0]?.results["b"]?.ok).toBe(false);
    expect(recovered[0]?.results["b"]?.error).toMatch(/interrupted/i);
  });
});

describe("audit repo", () => {
  it("records actions newest first and redacts secrets", () => {
    const { audit } = setup();
    audit.record("a", { n: 1 });
    audit.record("b", { accessToken: "leak", n: 2 });
    const rows = audit.recent();
    expect(rows.map((r) => r.action)).toEqual(["b", "a"]);
    expect(JSON.stringify(rows)).not.toContain("leak");
  });
});
