import { describe, expect, it } from "vitest";
import { createLogger, redact } from "../../src/core/logger.js";

describe("logger", () => {
  it("redacts sensitive keys at any depth but keeps harmless ones", () => {
    const out = redact({
      accessToken: "x",
      nested: { client_secret: "y", Authorization: "z", code: "c", errorCode: "E1" },
    });
    expect(out).toEqual({
      accessToken: "[redacted]",
      nested: { client_secret: "[redacted]", Authorization: "[redacted]", code: "[redacted]", errorCode: "E1" },
    });
  });

  it("writes one JSON line per call", () => {
    const lines: string[] = [];
    createLogger((l) => lines.push(l)).info("hello", { token: "abc", n: 1 });
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0] ?? "")).toMatchObject({ level: "info", msg: "hello", token: "[redacted]", n: 1 });
    expect(lines[0]).not.toContain("abc");
  });

  it("does not leak an Error's stack or extra fields", () => {
    const err = Object.assign(new Error("boom"), { token: "leak" });
    expect(JSON.stringify(redact({ error: err }))).not.toContain("leak");
  });
});
