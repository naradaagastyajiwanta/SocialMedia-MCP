import { existsSync, mkdtempSync, readdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { describe, expect, it } from "vitest";
import { createMediaService } from "../../src/services/media.service.js";
import { createAuditRepo } from "../../src/store/audit.repo.js";
import { openDb } from "../../src/store/db.js";
import { createUploadsRepo } from "../../src/store/uploads.repo.js";
import { testContext } from "../helpers/context.js";

const BASE = "https://social.example.com";
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypisom"), Buffer.alloc(100, 1)]);
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(100, 2)]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(100, 3)]);

function setup() {
  const dir = mkdtempSync(join(tmpdir(), "social-mcp-media-test-"));
  const ctx = testContext([], { publicBaseUrl: BASE, mediaDir: dir, mediaMaxBytes: 1000, mediaKeepSeconds: 3600 });
  return { ctx, svc: ctx.mediaService, dir };
}

/** A media service on its own database and a clock the test controls. */
function withClock(start: number, linkSeconds?: number) {
  const clock = { t: start };
  const dir = mkdtempSync(join(tmpdir(), "social-mcp-clock-test-"));
  const db = openDb(":memory:");
  const svc = createMediaService({
    uploads: createUploadsRepo(db, () => clock.t),
    audit: createAuditRepo(db),
    dir,
    maxBytes: 1000,
    retentionSeconds: 3600,
    publicBaseUrl: BASE,
    now: () => clock.t,
    ...(linkSeconds && { linkSeconds }),
  });
  return { clock, svc, dir };
}

const tokenOf = (uploadUrl: string) => uploadUrl.split("/upload/")[1]!;
const nameOf = (publicUrl: string) => publicUrl.split("/media/")[1]!;
const send = (body: Buffer | Buffer[]) => Readable.from(Array.isArray(body) ? body : [body]);

describe("mediaService.requestUpload", () => {
  it("returns a one-time upload link and the future public URL", () => {
    const r = setup().svc.requestUpload("clip.MP4");
    expect(r.uploadUrl).toMatch(new RegExp(`^${BASE}/upload/[0-9a-f]{48}$`));
    expect(r.publicUrl).toMatch(new RegExp(`^${BASE}/media/[0-9a-f]{32}\\.mp4$`));
    expect(r).toMatchObject({ maxMegabytes: expect.any(Number), keptHours: 1, linkValidSeconds: 900 });
    expect(r.curl).toContain("video/mp4");
    expect(r.curl).toContain(r.uploadUrl);
  });

  it("maps jpeg to jpg and rejects other types", () => {
    const { svc } = setup();
    expect(svc.requestUpload("a.jpeg").publicUrl).toMatch(/\.jpg$/);
    for (const bad of ["a.exe", "a.html", "a.svg", "a", "a.mp4.sh", "../../etc/passwd"]) {
      expect(() => svc.requestUpload(bad)).toThrow(/Unsupported file type/);
    }
  });

  it("needs PUBLIC_BASE_URL", () => {
    expect(() => testContext().mediaService.requestUpload("a.mp4")).toThrow(/PUBLIC_BASE_URL/);
  });
});

describe("mediaService.receive", () => {
  it("stores the file, serves it by its public name and audits the upload", async () => {
    const { ctx, svc } = setup();
    const r = svc.requestUpload("v.mp4");
    const done = await svc.receive(tokenOf(r.uploadUrl), send(MP4), MP4.length);
    expect(done).toEqual({ publicPath: `/media/${nameOf(r.publicUrl)}`, size: MP4.length });
    const found = svc.locate(nameOf(r.publicUrl));
    expect(found).toMatchObject({ contentType: "video/mp4", size: MP4.length });
    expect(await readFile(found!.path)).toEqual(MP4);
    expect(ctx.audit.recent()[0]).toMatchObject({ action: "upload_media", detail: { ext: "mp4", size: MP4.length } });
  });

  it("accepts jpg and png when their signature matches", async () => {
    const { svc } = setup();
    await svc.receive(tokenOf(svc.requestUpload("a.jpg").uploadUrl), send(JPG));
    await svc.receive(tokenOf(svc.requestUpload("a.png").uploadUrl), send(PNG));
  });

  it("accepts webp and pdf when their magic bytes match", async () => {
    const { svc } = setup();
    const WEBP = Buffer.concat([Buffer.from("RIFF"), Buffer.from([0, 0, 0, 0]), Buffer.from("WEBP"), Buffer.alloc(64)]);
    const PDF = Buffer.concat([Buffer.from("%PDF-1.7\n"), Buffer.alloc(64)]);
    await svc.receive(tokenOf(svc.requestUpload("slide.webp").uploadUrl), send(WEBP));
    await svc.receive(tokenOf(svc.requestUpload("deck.pdf").uploadUrl), send(PDF));
    await expect(
      svc.receive(tokenOf(svc.requestUpload("fake.pdf").uploadUrl), send(Buffer.from("NOTAPDF123456"))),
    ).rejects.toMatchObject({
      code: "INVALID_INPUT",
    });
  });

  it("works exactly once per link", async () => {
    const { svc } = setup();
    const token = tokenOf(svc.requestUpload("v.mp4").uploadUrl);
    await svc.receive(token, send(MP4));
    await expect(svc.receive(token, send(MP4))).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("rejects an unknown link", async () => {
    await expect(setup().svc.receive("f".repeat(48), send(MP4))).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("refuses content that does not match the extension, leaves nothing behind and burns the link", async () => {
    const { svc, dir } = setup();
    const r = svc.requestUpload("v.mp4");
    const html = Buffer.from("<html>this is not a video at all</html>");
    await expect(svc.receive(tokenOf(r.uploadUrl), send(html))).rejects.toMatchObject({
      code: "INVALID_INPUT",
      message: expect.stringContaining("not a valid .mp4"),
    });
    expect(svc.locate(nameOf(r.publicUrl))).toBeUndefined();
    expect(readdirSync(dir)).toEqual([]);
    await expect(svc.receive(tokenOf(r.uploadUrl), send(MP4))).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("refuses a tiny file that cannot carry a valid signature", async () => {
    const { svc } = setup();
    await expect(
      svc.receive(tokenOf(svc.requestUpload("v.mp4").uploadUrl), send(Buffer.from("hi"))),
    ).rejects.toMatchObject({
      code: "INVALID_INPUT",
    });
  });

  it("refuses an empty upload", async () => {
    const { svc } = setup();
    await expect(svc.receive(tokenOf(svc.requestUpload("v.mp4").uploadUrl), send([]))).rejects.toMatchObject({
      code: "INVALID_INPUT",
    });
  });

  it("enforces the size limit while streaming (no Content-Length needed) and by declared size", async () => {
    const { svc, dir } = setup();
    const big = [MP4, Buffer.alloc(950, 7)];
    await expect(svc.receive(tokenOf(svc.requestUpload("v.mp4").uploadUrl), send(big))).rejects.toMatchObject({
      message: expect.stringContaining("larger than"),
    });
    await expect(svc.receive(tokenOf(svc.requestUpload("v.mp4").uploadUrl), send(MP4), 5000)).rejects.toMatchObject({
      code: "INVALID_INPUT",
    });
    expect(readdirSync(dir)).toEqual([]);
  });

  it("reports an interrupted upload and cleans up", async () => {
    const { svc, dir } = setup();
    const r = svc.requestUpload("v.mp4");
    const broken = new Readable({
      read() {
        this.push(MP4);
        this.destroy(new Error("socket hang up"));
      },
    });
    await expect(svc.receive(tokenOf(r.uploadUrl), broken)).rejects.toMatchObject({ code: "NETWORK" });
    expect(svc.locate(nameOf(r.publicUrl))).toBeUndefined();
    expect(readdirSync(dir)).toEqual([]);
  });
});

describe("mediaService.locate and purge", () => {
  it("only serves well-formed names of finished uploads", async () => {
    const { svc } = setup();
    const r = svc.requestUpload("v.mp4");
    const name = nameOf(r.publicUrl);
    expect(svc.locate(name)).toBeUndefined(); // reserved, not uploaded yet
    await svc.receive(tokenOf(r.uploadUrl), send(MP4));
    expect(svc.locate(name)).toBeDefined();
    for (const bad of [name.replace(".mp4", ".jpg"), `../${name}`, `${name}/x`, name.toUpperCase(), "x.mp4", ""]) {
      expect(svc.locate(bad)).toBeUndefined();
    }
  });

  it("stops serving expired files and deletes them from disk and database", async () => {
    const { clock, svc, dir } = withClock(1_800_000_000);
    const r = svc.requestUpload("v.mp4");
    await svc.receive(tokenOf(r.uploadUrl), send(MP4));
    const name = nameOf(r.publicUrl);
    expect(readdirSync(dir)).toEqual([name]);

    clock.t += 3599;
    expect(svc.locate(name)).toBeDefined();
    expect(await svc.purge()).toBe(0);

    clock.t += 2;
    expect(svc.locate(name)).toBeUndefined();
    expect(await svc.purge()).toBe(1);
    expect(existsSync(join(dir, name))).toBe(false);
    expect(await svc.purge()).toBe(0);
  });

  it("expires an unused upload link", async () => {
    const { clock, svc } = withClock(1_800_000_000, 900);
    const token = tokenOf(svc.requestUpload("v.mp4").uploadUrl);
    clock.t += 901;
    await expect(svc.receive(token, send(MP4))).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("opens local uploaded media directly from disk without network calls and enforces maxBytes", async () => {
    const { svc } = setup();
    const r = svc.requestUpload("v.mp4");
    await svc.receive(tokenOf(r.uploadUrl), send(MP4));
    const local = await svc.openLocalMedia(r.publicUrl, 10_000);
    expect(local).toBeDefined();
    expect(local).toMatchObject({ size: MP4.length, contentType: "video/mp4" });
    expect(Buffer.from(await local!.blob.arrayBuffer())).toEqual(MP4);
    expect(await svc.openLocalMedia("https://cdn.other.test/v.mp4", 10_000)).toBeUndefined();
    await expect(svc.openLocalMedia(r.publicUrl, 10)).rejects.toMatchObject({ code: "INVALID_INPUT" });
  });

  it("sweeps stale orphaned files on disk during purge", async () => {
    const { writeFileSync, utimesSync } = await import("node:fs");
    const { clock, svc, dir } = withClock(1_800_000_000, 900);
    const orphan = join(dir, `${"a".repeat(32)}.part`);
    writeFileSync(orphan, "junk");
    const oldTime = clock.t - 1000;
    utimesSync(orphan, oldTime, oldTime);
    await svc.purge();
    expect(existsSync(orphan)).toBe(false);
  });
});
