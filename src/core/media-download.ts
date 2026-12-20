import { request as httpsRequest } from "node:https";
import { lookup as dnsLookup } from "node:dns";
import { isIP } from "node:net";
import { AppError } from "./errors.js";

function expandIpv6(ip: string): number[] | null {
  const halves = ip.toLowerCase().split("::");
  if (halves.length > 2) return null;

  const parseParts = (part: string): number[] | null => {
    if (!part) return [];
    const tokens = part.split(":");
    const out: number[] = [];
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i]!;
      if (tok.includes(".")) {
        if (i !== tokens.length - 1 || isIP(tok) !== 4) return null;
        const [a = 0, b = 0, c = 0, d = 0] = tok.split(".").map(Number);
        out.push((a << 8) | b, (c << 8) | d);
      } else {
        if (!/^[0-9a-f]{1,4}$/.test(tok)) return null;
        out.push(parseInt(tok, 16));
      }
    }
    return out;
  };

  if (halves.length === 1) {
    const full = parseParts(halves[0]!);
    return full && full.length === 8 ? full : null;
  }
  const left = parseParts(halves[0]!);
  const right = parseParts(halves[1]!);
  if (!left || !right || left.length + right.length >= 8) return null;
  return [...left, ...new Array<number>(8 - left.length - right.length).fill(0), ...right];
}

const hextetsToIpv4 = (hi: number, lo: number): string =>
  `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;

/** Addresses a media URL may never point to: loopback, private, link-local, CGNAT, multicast, reserved. */
export function isPublicIp(ip: string): boolean {
  const kind = isIP(ip);
  if (kind === 4) {
    const [a = 0, b = 0, c = 0] = ip.split(".").map(Number);
    return !(
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0) ||
      (a === 198 && (b === 18 || b === 19)) ||
      (a === 198 && b === 51 && c === 100) ||
      (a === 203 && b === 0 && c === 113) ||
      a >= 224
    );
  }
  if (kind === 6) {
    const h = expandIpv6(ip);
    if (!h) return false;
    const [h0 = 0, h1 = 0, h2 = 0, h3 = 0, h4 = 0, h5 = 0, h6 = 0, h7 = 0] = h;
    // Unspecified (::) and loopback (::1)
    if (h0 === 0 && h1 === 0 && h2 === 0 && h3 === 0 && h4 === 0 && h5 === 0 && h6 === 0 && h7 <= 1) return false;
    // IPv4-mapped IPv6 (::ffff:0:0/96) — handles both dotted and WHATWG hex-normalized forms (e.g. ::ffff:7f00:1)
    if (h0 === 0 && h1 === 0 && h2 === 0 && h3 === 0 && h4 === 0 && h5 === 0xffff) {
      return isPublicIp(hextetsToIpv4(h6, h7));
    }
    // Deprecated IPv4-compatible (::/96) and IPv4-translated (::ffff:0:0:0/96)
    if (h0 === 0 && h1 === 0 && h2 === 0 && h3 === 0 && h4 === 0 && h5 === 0) return false;
    if (h0 === 0 && h1 === 0 && h2 === 0 && h3 === 0 && h4 === 0xffff && h5 === 0) return false;
    // NAT64 well-known (64:ff9b::/96) and local-use (64:ff9b:1::/48)
    if (h0 === 0x0064 && h1 === 0xff9b && ((h2 === 0 && h3 === 0 && h4 === 0 && h5 === 0) || h2 === 1)) return false;
    // Discard-only (100::/64)
    if (h0 === 0x0100 && h1 === 0 && h2 === 0 && h3 === 0) return false;
    // 6to4 (2002::/16) — inspect embedded IPv4 address
    if (h0 === 0x2002) return isPublicIp(hextetsToIpv4(h1, h2));
    // Teredo (2001::/32), Benchmarking (2001:2::/48), Documentation (2001:db8::/32)
    if (h0 === 0x2001 && (h1 === 0x0000 || (h1 === 0x0002 && h2 === 0) || h1 === 0x0db8)) return false;
    // ULA (fc00::/7), Link-local (fe80::/10), Multicast (ff00::/8)
    if ((h0 & 0xfe00) === 0xfc00 || (h0 & 0xffc0) === 0xfe80 || (h0 & 0xff00) === 0xff00) return false;
    return true;
  }
  return false;
}

export interface FetchedMedia {
  blob: Blob;
  size: number;
  contentType: string;
}

export interface DownloadOptions {
  maxBytes: number;
  timeoutMs?: number;
  maxRedirects?: number;
  /** Test seam. Receives an already validated URL and must NOT follow redirects itself. */
  get?: (url: URL) => Promise<{
    status: number;
    headers: Record<string, string | string[] | undefined>;
    body: AsyncIterable<Uint8Array>;
  }>;
}

const blocked = (host: string) =>
  new AppError(
    "INVALID_INPUT",
    `Media URL points to a non-public address (${host}); only public https URLs are allowed`,
  );

export interface ResolvedAddress {
  address: string;
  family: number;
}
type Resolve = (hostname: string, cb: (err: Error | null, addresses: ResolvedAddress[]) => void) => void;

const resolveAll: Resolve = (hostname, cb) =>
  dnsLookup(hostname, { all: true }, (err, addresses) => cb(err, addresses));

type LookupCallback = (err: Error | null, address: string | ResolvedAddress[], family?: number) => void;

/**
 * Resolves the host and refuses any non-public address, at connect time, so DNS rebinding cannot slip through.
 * Node calls `lookup` with `all: true` (happy eyeballs) and then expects a list, otherwise a single address.
 */
export function createSafeLookup(resolve: Resolve = resolveAll) {
  return (hostname: string, options: { all?: boolean }, cb: LookupCallback): void => {
    resolve(hostname, (err, addresses) => {
      if (err) return cb(err, "", 4);
      if (addresses.length === 0 || addresses.some((a) => !isPublicIp(a.address))) return cb(blocked(hostname), "", 4);
      if (options.all) return cb(null, addresses);
      const first = addresses[0]!;
      cb(null, first.address, first.family);
    });
  };
}
const safeLookup = createSafeLookup() as NonNullable<Parameters<typeof httpsRequest>[1]>["lookup"];

function defaultGet(timeoutMs: number): NonNullable<DownloadOptions["get"]> {
  return (url) =>
    new Promise((resolve, reject) => {
      const req = httpsRequest(
        url,
        { method: "GET", lookup: safeLookup, timeout: timeoutMs, headers: { "user-agent": "social-mcp/0.1" } },
        (res) => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: res }),
      );
      req.on("timeout", () => req.destroy(new AppError("NETWORK", "Timed out while downloading the media")));
      req.on("error", (e) =>
        reject(
          e instanceof AppError
            ? e
            : new AppError("NETWORK", `Could not download the media: ${e.message}`, { cause: e }),
        ),
      );
      req.end();
    });
}

function validateUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new AppError("INVALID_INPUT", "Media URL is not a valid URL");
  }
  if (url.protocol !== "https:") throw new AppError("INVALID_INPUT", "Media URL must use https");
  if (url.username || url.password) throw new AppError("INVALID_INPUT", "Media URL must not contain credentials");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (isIP(host) && !isPublicIp(host)) throw blocked(host); // IP literals skip DNS lookup, so check them here
  return url;
}

const destroyQuietly = (body: AsyncIterable<Uint8Array>): void => {
  const maybe = body as { destroy?: () => void };
  if (typeof maybe.destroy === "function") maybe.destroy();
};

/** Downloads a public https file into memory with a hard size cap. Follows a few redirects, re-checking each hop. */
export async function downloadMedia(rawUrl: string, opts: DownloadOptions): Promise<FetchedMedia> {
  const get = opts.get ?? defaultGet(opts.timeoutMs ?? 60_000);
  let url = validateUrl(rawUrl);

  for (let hop = 0; hop <= (opts.maxRedirects ?? 3); hop++) {
    const res = await get(url);
    if ([301, 302, 303, 307, 308].includes(res.status)) {
      destroyQuietly(res.body);
      const location = res.headers["location"];
      if (typeof location !== "string")
        throw new AppError("PLATFORM_REJECTED", "Media URL redirected without a location");
      url = validateUrl(new URL(location, url).href);
      continue;
    }
    if (res.status !== 200) {
      destroyQuietly(res.body);
      throw new AppError("PLATFORM_REJECTED", `Media URL answered HTTP ${res.status}`);
    }

    const declared = Number(res.headers["content-length"] ?? 0);
    if (declared > opts.maxBytes) throw tooLarge(opts.maxBytes);
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of res.body) {
      size += chunk.byteLength;
      if (size > opts.maxBytes) throw tooLarge(opts.maxBytes);
      chunks.push(chunk);
    }
    const contentType = String(res.headers["content-type"] ?? "application/octet-stream")
      .split(";")[0]!
      .trim()
      .toLowerCase();
    return { blob: new Blob(chunks as BlobPart[], { type: contentType }), size, contentType };
  }
  throw new AppError("PLATFORM_REJECTED", "Media URL redirected too many times");
}

const tooLarge = (max: number) =>
  new AppError("INVALID_INPUT", `Media file is larger than the ${Math.round(max / 1024 / 1024)} MB limit`);
