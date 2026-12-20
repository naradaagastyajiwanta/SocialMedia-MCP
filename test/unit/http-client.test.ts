import { describe, expect, it, vi } from "vitest";
import { AppError } from "../../src/core/errors.js";
import { httpJson } from "../../src/core/http-client.js";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const url = "https://api.example.com/x";

describe("httpJson", () => {
  it("parses a JSON response", async () => {
    expect(await httpJson(url, { fetch: () => Promise.resolve(json({ a: 1 })) })).toEqual({ a: 1 });
  });

  it("retries GET on 503 and then succeeds", async () => {
    const f = vi
      .fn()
      .mockResolvedValueOnce(json({}, 503))
      .mockResolvedValueOnce(json({ ok: true }));
    expect(await httpJson(url, { fetch: f })).toEqual({ ok: true });
    expect(f).toHaveBeenCalledTimes(2);
  });

  it("NEVER retries POST, so a publish can not be duplicated", async () => {
    const f = vi.fn().mockResolvedValue(json({}, 503));
    await expect(httpJson(url, { method: "POST", body: "{}", fetch: f })).rejects.toMatchObject({ code: "NETWORK" });
    expect(f).toHaveBeenCalledTimes(1);
  });

  it.each([
    [401, "AUTH_EXPIRED"],
    [403, "AUTH_EXPIRED"],
    [429, "RATE_LIMITED"],
    [400, "PLATFORM_REJECTED"],
  ])("maps HTTP %i to %s without retrying", async (status, code) => {
    const f = vi.fn().mockResolvedValue(json({}, status));
    await expect(httpJson(url, { retries: 0, fetch: f })).rejects.toMatchObject({ code });
  });

  it("wraps network failures", async () => {
    const f = vi.fn().mockRejectedValue(new TypeError("fetch failed"));
    await expect(httpJson(url, { retries: 0, fetch: f })).rejects.toBeInstanceOf(AppError);
  });

  it("rejects oversized responses", async () => {
    await expect(
      httpJson(url, { maxBytes: 5, fetch: () => Promise.resolve(new Response('{"long":"value"}')) }),
    ).rejects.toMatchObject({
      code: "PLATFORM_REJECTED",
    });
  });

  it("aborts chunked oversized streams before buffering everything", async () => {
    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(new Uint8Array(10));
      },
      cancel() {
        cancelled = true;
      },
    });
    await expect(
      httpJson(url, { maxBytes: 5, fetch: () => Promise.resolve(new Response(stream)) }),
    ).rejects.toMatchObject({ code: "PLATFORM_REJECTED", message: "Response too large" });
    expect(cancelled).toBe(true);
  });

  it("honors Retry-After header on HTTP 429 GET retries", async () => {
    vi.useFakeTimers();
    try {
      const f = vi
        .fn()
        .mockResolvedValueOnce(new Response("{}", { status: 429, headers: { "retry-after": "1" } }))
        .mockResolvedValueOnce(json({ ok: true }));
      const p = httpJson(url, { fetch: f });
      await vi.advanceTimersByTimeAsync(999);
      expect(f).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(5);
      expect(await p).toEqual({ ok: true });
      expect(f).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("treats an empty body as null", async () => {
    expect(await httpJson(url, { fetch: () => Promise.resolve(new Response("", { status: 200 })) })).toBeNull();
  });
});

describe("httpJson: large integer ids", () => {
  const serve = (text: string) => () => Promise.resolve(new Response(text, { status: 200 }));

  it("keeps 17-digit ids exact (JSON.parse would round them)", async () => {
    const body = (await httpJson("https://x.test/", {
      fetch: serve('{"user_id": 17841400000000001, "data": [{"id":17841400000000123}]}'),
    })) as {
      user_id: string;
      data: { id: string }[];
    };
    expect(body.user_id).toBe("17841400000000001");
    expect(body.data[0]!.id).toBe("17841400000000123");
  });

  it("leaves ordinary numbers, decimals and strings alone (including colon-number sequences inside strings)", async () => {
    const caption = 'ref": 1234567890123456, done';
    const body = await httpJson("https://x.test/", {
      fetch: serve(
        JSON.stringify({ n: 1234567890123, f: 1.5, s: "17841400000000001", big: 1234567890123456.5, caption }),
      ),
    });
    expect(body).toMatchObject({ n: 1234567890123, f: 1.5, s: "17841400000000001", caption });
  });
});
