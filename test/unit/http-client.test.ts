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

  it("treats an empty body as null", async () => {
    expect(await httpJson(url, { fetch: () => Promise.resolve(new Response("", { status: 200 })) })).toBeNull();
  });
});
