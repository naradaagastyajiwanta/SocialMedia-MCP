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

describe("loadConfig: Instagram", () => {
  const ig = { INSTAGRAM_APP_ID: "123", INSTAGRAM_APP_SECRET: "s", PUBLIC_BASE_URL: "https://social.example.com/" };

  it("is optional", () => expect(loadConfig(valid).instagram).toBeUndefined());

  it("reads the app and trims the trailing slash of the public URL", () => {
    expect(loadConfig({ ...valid, ...ig })).toMatchObject({
      instagram: { appId: "123", appSecret: "s" },
      publicBaseUrl: "https://social.example.com",
    });
  });

  it("needs the id and secret together", () => {
    expect(() => loadConfig({ ...valid, INSTAGRAM_APP_ID: "1", PUBLIC_BASE_URL: ig.PUBLIC_BASE_URL })).toThrow(
      /together/,
    );
  });

  it("needs the public URL for OAuth redirects", () => {
    expect(() => loadConfig({ ...valid, INSTAGRAM_APP_ID: "1", INSTAGRAM_APP_SECRET: "s" })).toThrow(/PUBLIC_BASE_URL/);
  });

  it("treats empty values from .env.example as unset", () => {
    expect(() =>
      loadConfig({ ...valid, INSTAGRAM_APP_ID: "", INSTAGRAM_APP_SECRET: "", PUBLIC_BASE_URL: "" }),
    ).not.toThrow();
  });
});

describe("parseEnvFile", () => {
  it("parses values, quotes and ignores comments", () => {
    expect(parseEnvFile("# c\nA=1\nB='two'\n C = \"three\" \n")).toEqual({ A: "1", B: "two", C: "three" });
  });
});
