import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const IV_BYTES = 12;
const TAG_BYTES = 16;

export interface Crypto {
  encrypt(plain: string): string;
  decrypt(blob: string): string;
}

const parseKey = (keyBase64: string, label = "Encryption key"): Buffer => {
  const key = Buffer.from(keyBase64, "base64");
  if (key.length !== 32) throw new Error(`${label} must be 32 bytes`);
  return key;
};

const decryptWithKey = (raw: Buffer, key: Buffer): string => {
  const decipher = createDecipheriv("aes-256-gcm", key, raw.subarray(0, IV_BYTES));
  decipher.setAuthTag(raw.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
  return Buffer.concat([decipher.update(raw.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]).toString("utf8");
};

/**
 * AES-256-GCM. Output is raw base64(iv | tag | ciphertext). `keyBase64` must decode to 32 bytes.
 * Optional `prevKeyBase64` supports zero-downtime key rotation by falling back on decrypt.
 */
export function createCrypto(keyBase64: string, prevKeyBase64?: string): Crypto {
  const key = parseKey(keyBase64);
  const prevKey = prevKeyBase64 ? parseKey(prevKeyBase64, "Previous encryption key") : undefined;
  return {
    encrypt(plain) {
      const iv = randomBytes(IV_BYTES);
      const cipher = createCipheriv("aes-256-gcm", key, iv);
      const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64");
    },
    decrypt(blob) {
      const raw = Buffer.from(blob, "base64");
      if (raw.length < IV_BYTES + TAG_BYTES) throw new Error("Encrypted token payload is truncated or invalid");
      try {
        return decryptWithKey(raw, key);
      } catch (e) {
        if (!prevKey) throw e;
        return decryptWithKey(raw, prevKey);
      }
    },
  };
}
