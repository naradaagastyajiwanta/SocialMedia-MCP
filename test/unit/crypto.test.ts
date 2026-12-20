import { describe, expect, it } from "vitest";
import { createCrypto } from "../../src/core/crypto.js";
import { newKey } from "../helpers/context.js";

describe("crypto", () => {
  const c = createCrypto(newKey());

  it("round-trips text, including unicode", () => {
    expect(c.decrypt(c.encrypt("token-é-日本"))).toBe("token-é-日本");
  });

  it("uses a fresh IV, so equal input gives different ciphertext", () => {
    expect(c.encrypt("same")).not.toBe(c.encrypt("same"));
  });

  it("does not contain the plaintext", () => {
    expect(Buffer.from(c.encrypt("secret-value"), "base64").toString("utf8")).not.toContain("secret-value");
  });

  it("rejects tampered ciphertext", () => {
    const b = Buffer.from(c.encrypt("secret"), "base64");
    b[b.length - 1] = (b[b.length - 1] ?? 0) ^ 1;
    expect(() => c.decrypt(b.toString("base64"))).toThrow();
  });

  it("rejects ciphertext made with another key", () => {
    expect(() => createCrypto(newKey()).decrypt(c.encrypt("x"))).toThrow();
  });

  it("rejects a key that is not 32 bytes", () => {
    expect(() => createCrypto(Buffer.from("short").toString("base64"))).toThrow(/32 bytes/);
  });

  it("supports decrypting with a previous key during rotation and rejects truncated blobs", () => {
    const oldKey = newKey();
    const rotatedKey = newKey();
    const cipher = createCrypto(oldKey).encrypt("rotate-me");
    const rotated = createCrypto(rotatedKey, oldKey);
    expect(rotated.decrypt(cipher)).toBe("rotate-me");
    expect(rotated.decrypt(rotated.encrypt("fresh"))).toBe("fresh");
    expect(() => rotated.decrypt(Buffer.from("tiny").toString("base64"))).toThrow(/truncated/);
  });
});
