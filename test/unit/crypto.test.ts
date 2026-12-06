import { randomBytes } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";

// config.ts validates env at import time, so set it before importing crypto.
let encrypt: (s: string) => string;
let decrypt: (s: string) => string;

beforeAll(async () => {
  process.env.MCP_PATH_TOKEN = "t".repeat(32);
  process.env.TOKEN_ENC_KEY = randomBytes(32).toString("base64");
  ({ encrypt, decrypt } = await import("../../src/crypto.js"));
});

describe("crypto", () => {
  it("round-trips text, including unicode", () => {
    expect(decrypt(encrypt("token-é-日本"))).toBe("token-é-日本");
  });

  it("uses a fresh IV, so equal input gives different ciphertext", () => {
    expect(encrypt("same")).not.toBe(encrypt("same"));
  });

  it("does not contain the plaintext", () => {
    expect(Buffer.from(encrypt("secret-value"), "base64").toString("utf8")).not.toContain("secret-value");
  });

  it("rejects tampered ciphertext", () => {
    const b = Buffer.from(encrypt("secret"), "base64");
    b[b.length - 1] ^= 1;
    expect(() => decrypt(b.toString("base64"))).toThrow();
  });
});
