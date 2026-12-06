import { describe, expect, it } from "vitest";
import { loadConfig, parseEnvFile } from "../../src/config.js";
import { newKey } from "../helpers/context.js";

const valid = { MCP_PATH_TOKEN: "t".repeat(32), TOKEN_ENC_KEY: newKey() };

describe("loadConfig", () => {
  it("applies defaults", () => {
    expect(loadConfig(valid)).toMatchObject({ port: 8794, host: "127.0.0.1", dbPath: "social.db" });
  });

  it("reads overrides and coerces the port", () => {
    expect(loadConfig({ ...valid, SOCIAL_MCP_PORT: "9000" }).port).toBe(9000);
  });

  it("reports every bad variable in one error", () => {
    expect(() => loadConfig({ MCP_PATH_TOKEN: "short", TOKEN_ENC_KEY: "bad" })).toThrow(
      /MCP_PATH_TOKEN.*TOKEN_ENC_KEY/s,
    );
  });

  it("rejects an out-of-range port", () => {
    expect(() => loadConfig({ ...valid, SOCIAL_MCP_PORT: "70000" })).toThrow(/SOCIAL_MCP_PORT/);
  });
});

describe("parseEnvFile", () => {
  it("parses values, quotes and ignores comments", () => {
    expect(parseEnvFile("# c\nA=1\nB='two'\n C = \"three\" \n")).toEqual({ A: "1", B: "two", C: "three" });
  });
});
