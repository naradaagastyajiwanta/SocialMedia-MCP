import { AppError } from "./errors.js";

export interface HttpOptions {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  headers?: Record<string, string>;
  /** string, form data, or a Blob (binary uploads). */
  body?: string | URLSearchParams | Blob;
  timeoutMs?: number;
  maxBytes?: number;
  /** Extra attempts. Honoured ONLY for GET, so a publish call can never be repeated. */
  retries?: number;
  fetch?: typeof fetch;
  /** Turn a failed response's body into a precise error (e.g. Meta's `error.code`). Return undefined to use the default. */
  mapError?: (status: number, bodyText: string) => AppError | undefined;
}

const DEFAULTS = { timeoutMs: 15_000, maxBytes: 5 * 1024 * 1024, retries: 2 };
const RETRYABLE = new Set([429, 500, 502, 503, 504]);
const MAX_RETRY_AFTER_MS = 10_000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function retryDelayMs(res: Response, attempt: number): number {
  if (res.status === 429) {
    const header = res.headers.get("retry-after")?.trim();
    if (header) {
      if (/^\d+$/.test(header)) return Math.min(Number(header) * 1000, MAX_RETRY_AFTER_MS);
      const target = Date.parse(header);
      if (Number.isFinite(target)) return Math.max(0, Math.min(target - Date.now(), MAX_RETRY_AFTER_MS));
    }
  }
  return 200 * 2 ** (attempt - 1);
}

function statusToError(status: number, url: string): AppError {
  const host = new URL(url).host;
  if (status === 401 || status === 403)
    return new AppError("AUTH_EXPIRED", `${host} rejected the credentials (HTTP ${status})`);
  if (status === 429) return new AppError("RATE_LIMITED", `${host} rate limit reached (HTTP 429)`);
  if (status >= 500) return new AppError("NETWORK", `${host} is failing (HTTP ${status})`);
  return new AppError("PLATFORM_REJECTED", `${host} rejected the request (HTTP ${status})`);
}

async function readLimited(res: Response, maxBytes: number): Promise<string> {
  const declared = Number(res.headers.get("content-length") ?? 0);
  if (declared > maxBytes) throw new AppError("PLATFORM_REJECTED", "Response too large");
  if (!res.body) {
    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.byteLength > maxBytes) throw new AppError("PLATFORM_REJECTED", "Response too large");
    return new TextDecoder().decode(buf);
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new AppError("PLATFORM_REJECTED", "Response too large");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(merged);
}

export interface HttpResponse {
  status: number;
  headers: Headers;
  /** Parsed JSON, or null for an empty body. Validate it with zod. */
  body: unknown;
}

/** JSON request with timeout, size limit and GET-only retry. */
export async function httpRequest(url: string, opts: HttpOptions = {}): Promise<HttpResponse> {
  const { method = "GET", timeoutMs, maxBytes, fetch: doFetch = fetch } = { ...DEFAULTS, ...opts };
  const attempts = method === "GET" ? 1 + (opts.retries ?? DEFAULTS.retries) : 1;

  for (let attempt = 1; ; attempt++) {
    try {
      const res = await doFetch(url, {
        method,
        headers: opts.headers,
        body: opts.body,
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) {
        if (attempt < attempts && RETRYABLE.has(res.status)) {
          await res.body?.cancel().catch(() => undefined);
          await sleep(retryDelayMs(res, attempt));
          continue;
        }
        const body = opts.mapError ? await readLimited(res, maxBytes).catch(() => "") : "";
        throw opts.mapError?.(res.status, body) ?? statusToError(res.status, url);
      }
      const text = await readLimited(res, maxBytes);
      return { status: res.status, headers: res.headers, body: text ? parseJson(text) : null };
    } catch (e) {
      if (e instanceof AppError) throw e;
      if (attempt < attempts) {
        await sleep(200 * 2 ** (attempt - 1));
        continue;
      }
      throw new AppError("NETWORK", "Network request failed or timed out", { cause: e });
    }
  }
}

/**
 * Meta returns 17-digit ids as JSON numbers, and JSON.parse rounds anything above 2^53 without a warning.
 * Node 24's JSON.parse reviver exposes `context.source` with the exact raw token, so string contents
 * (such as captions or comments) are never corrupted.
 */
type ReviverWithContext = (this: unknown, key: string, value: unknown, context?: { source?: string }) => unknown;
const BIG_INT_TOKEN = /^-?\d{16,}$/;
const preserveBigIntIds: ReviverWithContext = (_key, value, context) =>
  typeof value === "number" && context?.source && BIG_INT_TOKEN.test(context.source) ? context.source : value;

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text, preserveBigIntIds);
  } catch (e) {
    throw new AppError("PLATFORM_REJECTED", "The platform answered with something that is not JSON", { cause: e });
  }
}

/** Same as `httpRequest` when only the JSON body matters. */
export async function httpJson(url: string, opts: HttpOptions = {}): Promise<unknown> {
  return (await httpRequest(url, opts)).body;
}
