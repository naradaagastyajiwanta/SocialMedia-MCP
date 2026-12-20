import { randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createContext } from "../../src/context.js";
import type { Logger } from "../../src/core/logger.js";
import type { PlatformAdapter } from "../../src/platforms/types.js";

export const silentLogger: Logger = { info: () => undefined, warn: () => undefined, error: () => undefined };

export const newKey = (): string => randomBytes(32).toString("base64");

/** In-memory app with fake adapters. Never touches the network or a real account. */
export function testContext(
  adapters: PlatformAdapter[] = [],
  extra: Partial<Parameters<typeof createContext>[0]> = {},
) {
  return createContext(
    { dbPath: ":memory:", encKey: newKey(), mediaDir: mkdtempSync(join(tmpdir(), "social-mcp-test-")), ...extra },
    { adapters: Object.fromEntries(adapters.map((a) => [a.platform, a])), logger: silentLogger },
  );
}

export function fakeAdapter(
  platform: string,
  publish: PlatformAdapter["publish"] = () => Promise.resolve({ ok: true, postId: `${platform}-1` }),
  validate: PlatformAdapter["validate"] = () => [],
  extras: Partial<Pick<PlatformAdapter, "auth" | "read" | "remove" | "comments" | "updatePost">> = {},
): PlatformAdapter & { calls: number } {
  const adapter = {
    platform,
    calls: 0,
    validate,
    ...extras,
    publish(input: Parameters<PlatformAdapter["publish"]>[0]) {
      adapter.calls++;
      return publish(input);
    },
  };
  return adapter;
}
