import { mkdtempSync, readdirSync } from "node:fs";
import { relative } from "node:path";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../src/http/app.js";
import { testContext } from "../helpers/context.js";

const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypisom"), Buffer.alloc(992, 1)]);
const dir = mkdtempSync(join(tmpdir(), "social-mcp-http-media-"));
let base = "";
let ctx: ReturnType<typeof testContext>;
let close: () => void = () => undefined;

beforeAll(async () => {
  ctx = testContext([], { publicBaseUrl: "http://placeholder", mediaDir: dir, mediaMaxBytes: 5000 });
  const server = createApp(ctx, "t".repeat(40)).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  close = () => server.close();
});
afterAll(() => close());

const reserve = (name = "v.mp4") => {
  const r = ctx.mediaService.requestUpload(name);
  return { token: r.uploadUrl.split("/upload/")[1]!, name: r.publicUrl.split("/media/")[1]! };
};
const put = (token: string, body: Blob | string, type = "video/mp4") =>
  fetch(`${base}/upload/${token}`, { method: "PUT", headers: { "content-type": type }, body });

describe("upload and download over HTTP", () => {
  it("uploads with PUT, then serves the file publicly with the right headers", async () => {
    const { token, name } = reserve();
    const up = await put(token, new Blob([MP4]));
    expect(up.status).toBe(201);
    expect(await up.json()).toMatchObject({ ok: true, size: MP4.length });
    expect(up.headers.get("cache-control")).toBe("no-store");

    const res = await fetch(`${base}/media/${name}`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("video/mp4");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("accept-ranges")).toBe("bytes");
    expect(Buffer.from(await res.arrayBuffer())).toEqual(MP4);
  });

  it("supports Range requests (Instagram fetches videos in parts)", async () => {
    const { token, name } = reserve();
    await put(token, new Blob([MP4]));
    const res = await fetch(`${base}/media/${name}`, { headers: { range: "bytes=0-99" } });
    expect(res.status).toBe(206);
    expect(res.headers.get("content-range")).toBe(`bytes 0-99/${MP4.length}`);
    expect((await res.arrayBuffer()).byteLength).toBe(100);
  });

  it("serves a browser upload page on GET /upload/:token without consuming the link", async () => {
    const { token } = reserve("clip.mp4");
    const page = await fetch(`${base}/upload/${token}`);
    expect(page.status).toBe(200);
    expect(page.headers.get("content-type")).toContain("text/html");
    expect(page.headers.get("cache-control")).toBe("no-store");
    expect(await page.text()).toContain("Upload .mp4");

    // Link is still usable for PUT afterwards
    expect((await put(token, new Blob([MP4]))).status).toBe(201);
    expect((await fetch(`${base}/upload/${token}`)).status).toBe(404);
  });

  it("uses each link once", async () => {
    const { token } = reserve();
    expect((await put(token, new Blob([MP4]))).status).toBe(201);
    expect((await put(token, new Blob([MP4]))).status).toBe(404);
  });

  it("answers 404 for unknown links and for names that were never uploaded", async () => {
    expect((await put("f".repeat(48), new Blob([MP4]))).status).toBe(404);
    expect((await fetch(`${base}/media/${"a".repeat(32)}.mp4`)).status).toBe(404);
    expect((await fetch(`${base}/media/${reserve().name}`)).status).toBe(404); // reserved but empty
  });

  it("rejects a file that is not what its name says, with 400 and no leftovers", async () => {
    const before = readdirSync(dir).length;
    const { token } = reserve();
    const res = await put(token, "<html>definitely not a video</html>");
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ ok: false, error: expect.stringContaining("not a valid .mp4") });
    expect(readdirSync(dir).length).toBe(before);
  });

  it("rejects an oversized upload with 400", async () => {
    const { token } = reserve();
    const res = await put(token, new Blob([MP4, Buffer.alloc(6000, 9)]));
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: expect.stringContaining("larger than") });
  });

  it("cannot read files by path tricks", async () => {
    for (const p of ["../.env", "..%2F.env", "%2e%2e/%2e%2e/etc/passwd", ".env"]) {
      expect((await fetch(`${base}/media/${p}`)).status).toBe(404);
    }
  });
});

describe("relative media folder (as configured in production: data/media)", () => {
  it("still serves files, regardless of the working directory", async () => {
    const relDir = relative(process.cwd(), mkdtempSync(join(tmpdir(), "social-mcp-rel-")));
    expect(relDir.startsWith("/")).toBe(false);
    const rctx = testContext([], { publicBaseUrl: "http://placeholder", mediaDir: relDir });
    const server = createApp(rctx, "t".repeat(40)).listen(0, "127.0.0.1");
    await new Promise((r) => server.once("listening", r));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const r = rctx.mediaService.requestUpload("v.mp4");
      const up = await fetch(`${url}/upload/${r.uploadUrl.split("/upload/")[1]!}`, {
        method: "PUT",
        body: new Blob([MP4]),
      });
      expect(up.status).toBe(201);
      const res = await fetch(`${url}/media/${r.publicUrl.split("/media/")[1]!}`);
      expect(res.status).toBe(200);
      expect(Buffer.from(await res.arrayBuffer())).toEqual(MP4);
    } finally {
      server.close();
    }
  });
});
