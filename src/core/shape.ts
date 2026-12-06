/**
 * Describes the structure of an untrusted JSON value WITHOUT its values, e.g. `{data: [{access_token: string, user_id: number}]}`.
 * Safe to put in error messages and logs: tokens and personal data never appear.
 */
export function describeShape(value: unknown, depth = 4): string {
  if (value === null) return "null";
  if (Array.isArray(value))
    return value.length === 0
      ? "[]"
      : depth <= 0
        ? "[…]"
        : `[${describeShape(value[0], depth - 1)}${value.length > 1 ? ", …" : ""}]`;
  if (typeof value === "object") {
    if (depth <= 0) return "{…}";
    const entries = Object.entries(value as Record<string, unknown>).slice(0, 20);
    return `{${entries.map(([k, v]) => `${k.slice(0, 40)}: ${describeShape(v, depth - 1)}`).join(", ")}}`;
  }
  return typeof value;
}
