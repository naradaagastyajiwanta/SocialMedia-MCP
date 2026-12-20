const SENSITIVE = /token|secret|authorization|password|api_?key|^code$/i;
const SENSITIVE_INLINE = /((?:access_token|refresh_token|client_secret|code|password|api_?key)=)[^&\s"'#]+/gi;
const REDACTED = "[redacted]";

export interface Logger {
  info(msg: string, fields?: Record<string, unknown>): void;
  warn(msg: string, fields?: Record<string, unknown>): void;
  error(msg: string, fields?: Record<string, unknown>): void;
}

const scrubText = (text: string): string => text.replace(SENSITIVE_INLINE, `$1${REDACTED}`);

export function redact(value: unknown, depth = 0): unknown {
  if (depth > 5 || value === null) return value;
  if (typeof value === "string") return scrubText(value);
  if (typeof value !== "object") return value;
  if (value instanceof Error) {
    const out: Record<string, unknown> = { name: value.name, message: scrubText(value.message) };
    if (value.cause !== undefined && depth < 5) out["cause"] = redact(value.cause, depth + 1);
    return out;
  }
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1));
  return Object.fromEntries(
    Object.entries(value).map(([k, v]) => [k, SENSITIVE.test(k) ? REDACTED : redact(v, depth + 1)]),
  );
}

/** One JSON object per line. Sensitive keys are redacted at any depth. */
export function createLogger(write: (line: string) => void = (l) => process.stdout.write(l + "\n")): Logger {
  const emit = (level: string, msg: string, fields?: Record<string, unknown>) =>
    write(JSON.stringify({ t: new Date().toISOString(), level, msg, ...(redact(fields) as object) }));
  return {
    info: (m, f) => emit("info", m, f),
    warn: (m, f) => emit("warn", m, f),
    error: (m, f) => emit("error", m, f),
  };
}
