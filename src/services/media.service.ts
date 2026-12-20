import { createWriteStream, openAsBlob } from "node:fs";
import { mkdir, readdir, rename, rm, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { Transform, type Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { AppError } from "../core/errors.js";
import type { FetchedMedia } from "../core/media-download.js";
import type { AuditRepo } from "../store/audit.repo.js";
import type { Upload, UploadsRepo } from "../store/uploads.repo.js";

/** Allowed types. The file's first bytes must match, so an upload cannot pretend to be something else. */
const TYPES: Record<string, { contentType: string; matches: (head: Buffer) => boolean }> = {
  mp4: { contentType: "video/mp4", matches: (h) => h.subarray(4, 8).toString("latin1") === "ftyp" },
  mov: { contentType: "video/quicktime", matches: (h) => h.subarray(4, 8).toString("latin1") === "ftyp" },
  jpg: { contentType: "image/jpeg", matches: (h) => h[0] === 0xff && h[1] === 0xd8 && h[2] === 0xff },
  png: { contentType: "image/png", matches: (h) => h.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])) },
  webp: {
    contentType: "image/webp",
    matches: (h) => h.subarray(0, 4).toString("latin1") === "RIFF" && h.subarray(8, 12).toString("latin1") === "WEBP",
  },
  pdf: { contentType: "application/pdf", matches: (h) => h.subarray(0, 5).toString("latin1") === "%PDF-" },
};
const HEAD_BYTES = 12;
export const MEDIA_FILE = /^([0-9a-f]{32})\.(mp4|mov|jpg|png|webp|pdf)$/;

export interface MediaServiceDeps {
  uploads: UploadsRepo;
  audit: AuditRepo;
  dir: string;
  maxBytes: number;
  /** How long a finished upload stays online. */
  retentionSeconds: number;
  /** How long an upload link works. */
  linkSeconds?: number;
  publicBaseUrl?: string;
  now?: () => number;
}

export interface UploadRequest {
  uploadUrl: string;
  webUploadUrl: string;
  publicUrl: string;
  maxMegabytes: number;
  linkValidSeconds: number;
  keptHours: number;
  curl: string;
}

/** Counts bytes, checks the file signature on the first bytes and refuses anything over the limit. */
function guard(ext: string, maxBytes: number): Transform {
  let size = 0;
  let head = Buffer.alloc(0);
  let checked = false;
  return new Transform({
    transform(chunk: Buffer, _enc, cb) {
      size += chunk.length;
      if (size > maxBytes)
        return cb(new AppError("INVALID_INPUT", `File is larger than the ${Math.round(maxBytes / 1048576)} MB limit`));
      if (!checked) {
        head = Buffer.concat([head, chunk]).subarray(0, HEAD_BYTES);
        if (head.length >= HEAD_BYTES) {
          checked = true;
          if (!TYPES[ext]?.matches(head))
            return cb(new AppError("INVALID_INPUT", `The file content is not a valid .${ext}`));
        }
      }
      cb(null, chunk);
    },
    flush(cb) {
      if (!checked && !TYPES[ext]?.matches(Buffer.concat([head, Buffer.alloc(HEAD_BYTES)])))
        return cb(new AppError("INVALID_INPUT", `The file content is not a valid .${ext}`));
      cb();
    },
  });
}

export function createMediaService({
  uploads,
  audit,
  dir,
  maxBytes,
  retentionSeconds,
  linkSeconds = 900,
  publicBaseUrl,
  now = () => Math.floor(Date.now() / 1000),
}: MediaServiceDeps) {
  // Always absolute: Express sendFile refuses relative paths, and the process directory must not matter.
  const root = resolve(dir);
  const filePath = (u: Pick<Upload, "id" | "ext">) => join(root, `${u.id}.${u.ext}`);

  return {
    maxBytes,

    /** Reserves a name and a one-time upload link. Nothing exists on disk yet. */
    requestUpload(filename: string): UploadRequest {
      if (!publicBaseUrl)
        throw new AppError("INVALID_INPUT", "PUBLIC_BASE_URL is not configured, so uploads cannot get a public URL");
      const raw = /\.([A-Za-z0-9]{1,5})$/.exec(filename.trim())?.[1]?.toLowerCase();
      const ext = raw === "jpeg" ? "jpg" : raw;
      if (!ext || !TYPES[ext])
        throw new AppError(
          "INVALID_INPUT",
          `Unsupported file type. Use one of: ${Object.keys(TYPES).join(", ")}, jpeg`,
        );

      const { id, token } = uploads.create(ext, TYPES[ext].contentType, linkSeconds);
      const uploadUrl = `${publicBaseUrl}/upload/${token}`;
      return {
        uploadUrl,
        webUploadUrl: uploadUrl,
        publicUrl: `${publicBaseUrl}/media/${id}.${ext}`,
        maxMegabytes: Math.round(maxBytes / 1048576),
        linkValidSeconds: linkSeconds,
        keptHours: Math.round(retentionSeconds / 3600),
        curl: `curl -T "<path-to-file>" -H "Content-Type: ${TYPES[ext].contentType}" ${uploadUrl}`,
      };
    },

    /** Checks a pending upload token without consuming it, for rendering GET /upload/:token. */
    inspectUpload(token: string): { ext: string; contentType: string; maxMegabytes: number } | undefined {
      const upload = uploads.getPending(token);
      if (!upload) return undefined;
      return {
        ext: upload.ext,
        contentType: upload.contentType,
        maxMegabytes: Math.round(maxBytes / 1048576),
      };
    },

    /** Streams the request body to disk. The upload link works once, even if this fails. */
    async receive(
      token: string,
      body: Readable,
      declaredBytes?: number,
    ): Promise<{ publicPath: string; size: number }> {
      const upload = uploads.claim(token);
      if (!upload) throw new AppError("NOT_FOUND", "Upload link not found, already used, or expired");
      const tmp = join(root, `${upload.id}.part`);
      try {
        if (declaredBytes !== undefined && declaredBytes > maxBytes)
          throw new AppError("INVALID_INPUT", `File is larger than the ${Math.round(maxBytes / 1048576)} MB limit`);
        await mkdir(root, { recursive: true, mode: 0o700 });
        const counter = guard(upload.ext, maxBytes);
        let size = 0;
        counter.on("data", (c: Buffer) => (size += c.length));
        await pipeline(body, counter, createWriteStream(tmp, { mode: 0o600 }));
        if (size === 0) throw new AppError("INVALID_INPUT", "The upload was empty");
        await rename(tmp, filePath(upload));
        uploads.markReady(upload.id, size, now() + retentionSeconds);
        audit.record("upload_media", { id: upload.id, ext: upload.ext, size });
        return { publicPath: `/media/${upload.id}.${upload.ext}`, size };
      } catch (e) {
        await rm(tmp, { force: true });
        uploads.remove(upload.id);
        throw e instanceof AppError ? e : new AppError("NETWORK", "The upload was interrupted", { cause: e });
      }
    },

    /** The file behind a public name, if it is finished and not expired. */
    locate(
      name: string,
    ): { path: string; root: string; filename: string; contentType: string; size: number } | undefined {
      const m = MEDIA_FILE.exec(name);
      if (!m?.[1]) return undefined;
      const u = uploads.getServable(m[1]);
      if (!u || u.ext !== m[2]) return undefined;
      const filename = `${u.id}.${u.ext}`;
      return { path: filePath(u), root, filename, contentType: u.contentType, size: u.size ?? 0 };
    },

    /** Opens a local uploaded file directly from disk as a Blob, avoiding HTTPS hairpin loops and RAM buffering. */
    async openLocalMedia(rawUrl: string, maxBytes: number): Promise<FetchedMedia | undefined> {
      if (!publicBaseUrl) return undefined;
      const prefix = `${publicBaseUrl}/media/`;
      if (!rawUrl.startsWith(prefix)) return undefined;
      const name = rawUrl.slice(prefix.length).split(/[?#]/)[0] ?? "";
      const file = this.locate(name);
      if (!file) return undefined;
      if (file.size > maxBytes) {
        throw new AppError("INVALID_INPUT", `Media file is larger than the ${Math.round(maxBytes / 1048576)} MB limit`);
      }
      const blob = await openAsBlob(file.path, { type: file.contentType });
      return { blob, size: file.size, contentType: file.contentType };
    },

    /** Extends expiry of any local uploaded media URLs so scheduled posts keep their files until publish time. */
    retainUntil(urls: string[], targetUnixSeconds: number, bufferSeconds = 86_400): number {
      if (!publicBaseUrl) return 0;
      const prefix = `${publicBaseUrl}/media/`;
      const minExpiry = targetUnixSeconds + bufferSeconds;
      let extended = 0;
      for (const rawUrl of urls) {
        if (!rawUrl.startsWith(prefix)) continue;
        const name = rawUrl.slice(prefix.length).split(/[?#]/)[0] ?? "";
        const m = MEDIA_FILE.exec(name);
        if (m?.[1] && uploads.extendExpiry(m[1], minExpiry)) extended++;
      }
      return extended;
    },

    /** Removes expired uploads and stale orphaned disk files. Safe to run often. */
    async purge(): Promise<number> {
      const expired = uploads.purgeExpired();
      await Promise.all(
        expired.flatMap((u) => [rm(filePath(u), { force: true }), rm(join(root, `${u.id}.part`), { force: true })]),
      );
      const active = uploads.activeIds();
      const orphanCutoffMs = (now() - linkSeconds) * 1000;
      const entries = await readdir(root).catch(() => [] as string[]);
      for (const entry of entries) {
        const partMatch = /^([0-9a-f]{32})\.part$/.exec(entry);
        const fileMatch = MEDIA_FILE.exec(entry);
        const id = partMatch?.[1] ?? fileMatch?.[1];
        if (!id || active.has(id)) continue;
        const full = join(root, entry);
        const info = await stat(full).catch(() => undefined);
        if (info && info.isFile() && info.mtimeMs <= orphanCutoffMs) {
          await rm(full, { force: true });
        }
      }
      return expired.length;
    },
  };
}
export type MediaService = ReturnType<typeof createMediaService>;
