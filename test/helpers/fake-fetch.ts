import { readFileSync } from "node:fs";
import { join } from "node:path";

export interface Call {
  method: string;
  path: string;
  host: string;
  query: URLSearchParams;
  form: URLSearchParams;
  headers: Headers;
  /** Parsed JSON request body, when it was sent as a JSON string. */
  json: unknown;
  /** Size in bytes of a binary (Blob) request body. */
  blobSize: number | undefined;
}

interface ReplyShape {
  status?: number;
  /** Serialised as JSON. Omit for an empty body. */
  body?: unknown;
  headers?: Record<string, string>;
}
type Reply = ReplyShape | ((call: Call) => ReplyShape);

export const fixture = (platform: string, name: string): unknown =>
  JSON.parse(readFileSync(join(import.meta.dirname, "..", "fixtures", platform, `${name}.json`), "utf8"));

/**
 * A fake `fetch` driven by "METHOD /path" routes (host and API version are ignored).
 * Several replies for one route are consumed in order; the last one repeats. Every call is recorded.
 */
export function fakeFetch(routes: Record<string, Reply | Reply[]>) {
  const calls: Call[] = [];
  const used = new Map<string, number>();
  const impl = (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    const method = init?.method ?? "GET";
    const path = url.pathname.replace(/^\/v\d+\.\d+/, "");
    const rawBody = init?.body;
    const call: Call = {
      method,
      path,
      host: url.host,
      query: url.searchParams,
      form: new URLSearchParams(rawBody instanceof URLSearchParams ? rawBody : ""),
      headers: new Headers(init?.headers),
      json: typeof rawBody === "string" ? (JSON.parse(rawBody) as unknown) : undefined,
      blobSize: rawBody instanceof Blob ? rawBody.size : undefined,
    };
    calls.push(call);
    const key = `${method} ${path}`;
    const entry = routes[key] ?? routes[`${method} *`];
    if (!entry) return Promise.reject(new Error(`unexpected request: ${key}`));
    const list = Array.isArray(entry) ? entry : [entry];
    const n = used.get(key) ?? 0;
    used.set(key, n + 1);
    const reply = list[Math.min(n, list.length - 1)] as Reply;
    const { status = 200, body, headers } = typeof reply === "function" ? reply(call) : reply;
    return Promise.resolve(
      new Response(body === undefined ? null : JSON.stringify(body), { status, ...(headers && { headers }) }),
    );
  };
  return {
    fetch: impl,
    calls,
    count: (key: string) => calls.filter((c) => `${c.method} ${c.path}` === key).length,
  };
}
