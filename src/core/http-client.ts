import { AppError } from "./errors.js";

export interface HttpOptions {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  headers?: Record<string, string>;
  body?: string | URLSearchParams;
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
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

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
  const text = await res.text();
  if (text.length > maxBytes) throw new AppError("PLATFORM_REJECTED", "Response too large");
  return text;
}

/** JSON request with timeout, size limit and GET-only retry. Returns `unknown`: validate it with zod. */
export async function httpJson(url: string, opts: HttpOptions = {}): Promise<unknown> {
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
          await sleep(200 * 2 ** (attempt - 1));
          continue;
        }
        const body = opts.mapError ? await readLimited(res, maxBytes).catch(() => "") : "";
        throw opts.mapError?.(res.status, body) ?? statusToError(res.status, url);
      }
      const text = await readLimited(res, maxBytes);
      return text ? (JSON.parse(text) as unknown) : null;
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
