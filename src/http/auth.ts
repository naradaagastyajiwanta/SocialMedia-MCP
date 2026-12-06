import { timingSafeEqual } from "node:crypto";

/** Constant-time comparison of the secret path token. */
export function isValidToken(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
