import { describe, expect, it, vi } from "vitest";
import { downloadMedia, isPublicIp, type DownloadOptions } from "../../src/core/media-download.js";

type Get = NonNullable<DownloadOptions["get"]>;
const reply =
  (status: number, headers: Record<string, string>, ...chunks: string[]): Get =>
  () =>
    Promise.resolve({
      status,
      headers,
      body: (function* () {
        for (const c of chunks) yield new TextEncoder().encode(c);
      })() as unknown as AsyncIterable<Uint8Array>,
    });

describe("isPublicIp", () => {
  it.each([
    "127.0.0.1",
    "10.1.2.3",
    "172.16.0.1",
    "172.31.255.255",
    "192.168.1.1",
    "169.254.169.254",
    "100.64.0.1",
    "0.0.0.0",
    "224.0.0.1",
    "255.255.255.255",
    "::1",
    "::",
    "fe80::1",
    "fc00::1",
    "fd12::1",
    "ff02::1",
    "::ffff:127.0.0.1",
    "::ffff:10.0.0.1",
    "2001:db8::1",
  ])("blocks %s", (ip) => expect(isPublicIp(ip)).toBe(false));

  it.each(["8.8.8.8", "1.1.1.1", "172.15.0.1", "172.32.0.1", "100.63.0.1", "2606:4700:4700::1111", "::ffff:8.8.8.8"])(
    "allows %s",
    (ip) => expect(isPublicIp(ip)).toBe(true),
  );

  it("rejects things that are not IPs", () => expect(isPublicIp("example.com")).toBe(false));
});

describe("downloadMedia: URL rules (no network)", () => {
  const opts = { maxBytes: 1000 };
  it.each([
    ["http://cdn.example.com/a.jpg", /https/],
    ["not a url", /valid URL/],
    ["https://user:pw@cdn.example.com/a.jpg", /credentials/],
    ["https://127.0.0.1/a.jpg", /non-public/],
    ["https://169.254.169.254/latest/meta-data", /non-public/],
    ["https://[::1]/a.jpg", /non-public/],
    ["https://10.0.0.5/a.jpg", /non-public/],
  ])("rejects %s", async (url, message) => {
    await expect(downloadMedia(url, opts)).rejects.toMatchObject({
      code: "INVALID_INPUT",
      message: expect.stringMatching(message),
    });
  });

  it("rejects a hostname that resolves to loopback (real DNS lookup, connect-time check)", async () => {
    await expect(downloadMedia("https://localhost/a.jpg", { ...opts, timeoutMs: 3000 })).rejects.toThrow(/non-public/);
  });
});

describe("downloadMedia: transfer", () => {
  it("returns the bytes, size and a normalised content type", async () => {
    const m = await downloadMedia("https://cdn.example.com/a.mp4", {
      maxBytes: 100,
      get: reply(200, { "content-type": "Video/MP4; charset=x" }, "ab", "cde"),
    });
    expect(m).toMatchObject({ size: 5, contentType: "video/mp4" });
    expect(await m.blob.text()).toBe("abcde");
  });

  it("stops at the size cap even without a Content-Length header", async () => {
    await expect(
      downloadMedia("https://cdn.example.com/a", { maxBytes: 4, get: reply(200, {}, "abc", "def") }),
    ).rejects.toMatchObject({ message: expect.stringContaining("larger than") });
  });

  it("refuses early when Content-Length is over the cap", async () => {
    await expect(
      downloadMedia("https://cdn.example.com/a", { maxBytes: 4, get: reply(200, { "content-length": "999" }, "x") }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
  });

  it("reports non-200 answers", async () => {
    await expect(
      downloadMedia("https://cdn.example.com/a", { maxBytes: 9, get: reply(404, {}) }),
    ).rejects.toMatchObject({ message: expect.stringContaining("HTTP 404") });
  });

  it("follows a redirect and re-validates the new address", async () => {
    const get = vi
      .fn<Get>()
      .mockImplementationOnce(reply(302, { location: "https://cdn2.example.com/real.jpg" }))
      .mockImplementationOnce(reply(200, { "content-type": "image/jpeg" }, "ok"));
    const m = await downloadMedia("https://cdn.example.com/a.jpg", { maxBytes: 9, get });
    expect(m.size).toBe(2);
    expect(get.mock.calls[1]![0].href).toBe("https://cdn2.example.com/real.jpg");
  });

  it("refuses a redirect to an internal address (SSRF via redirect)", async () => {
    const get = reply(302, { location: "https://169.254.169.254/latest/meta-data" });
    await expect(downloadMedia("https://cdn.example.com/a.jpg", { maxBytes: 9, get })).rejects.toMatchObject({
      message: expect.stringMatching(/non-public/),
    });
  });

  it("refuses a redirect downgraded to http", async () => {
    await expect(
      downloadMedia("https://cdn.example.com/a", {
        maxBytes: 9,
        get: reply(301, { location: "http://cdn.example.com/a" }),
      }),
    ).rejects.toMatchObject({ message: expect.stringMatching(/https/) });
  });

  it("gives up after too many redirects", async () => {
    await expect(
      downloadMedia("https://cdn.example.com/a", {
        maxBytes: 9,
        maxRedirects: 2,
        get: reply(302, { location: "https://cdn.example.com/a" }),
      }),
    ).rejects.toMatchObject({ message: expect.stringContaining("too many") });
  });
});
