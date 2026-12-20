import { describe, expect, it } from "vitest";
import { loadConfig, parseEnvFile } from "../../src/config.js";
import { newKey } from "../helpers/context.js";

const valid = { MCP_PATH_TOKEN: "t".repeat(32), TOKEN_ENC_KEY: newKey() };

describe("loadConfig", () => {
  it("applies defaults", () => {
    expect(loadConfig(valid)).toMatchObject({
      port: 8794,
      host: "127.0.0.1",
      dbPath: "social.db",
      appName: "SocialMedia-MCP",
    });
  });

  it("reads optional branding overrides", () => {
    expect(loadConfig({ ...valid, APP_NAME: "My Brand", CONTACT_EMAIL: "ops@example.com" })).toMatchObject({
      appName: "My Brand",
      contactEmail: "ops@example.com",
    });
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

  it("accepts an optional TOKEN_ENC_KEY_PREV for key rotation", () => {
    const prev = newKey();
    expect(loadConfig({ ...valid, TOKEN_ENC_KEY_PREV: prev }).encKeyPrev).toBe(prev);
    expect(() => loadConfig({ ...valid, TOKEN_ENC_KEY_PREV: "bad" })).toThrow(/TOKEN_ENC_KEY_PREV/);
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

describe("loadConfig: YouTube and LinkedIn", () => {
  const base = { ...valid, PUBLIC_BASE_URL: "https://social.example.com" };

  it("are optional", () => {
    const c = loadConfig(valid);
    expect(c.youtube).toBeUndefined();
    expect(c.linkedin).toBeUndefined();
  });

  it("reads Google and LinkedIn credentials", () => {
    expect(
      loadConfig({
        ...base,
        GOOGLE_CLIENT_ID: "g",
        GOOGLE_CLIENT_SECRET: "gs",
        LINKEDIN_CLIENT_ID: "l",
        LINKEDIN_CLIENT_SECRET: "ls",
      }),
    ).toMatchObject({
      youtube: { clientId: "g", clientSecret: "gs" },
      linkedin: { clientId: "l", clientSecret: "ls" },
    });
  });

  it("needs each id and secret together", () => {
    expect(() => loadConfig({ ...base, GOOGLE_CLIENT_ID: "g" })).toThrow(/GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET/);
    expect(() => loadConfig({ ...base, LINKEDIN_CLIENT_SECRET: "s" })).toThrow(
      /LINKEDIN_CLIENT_ID and LINKEDIN_CLIENT_SECRET/,
    );
  });

  it("needs the public URL", () => {
    expect(() => loadConfig({ ...valid, LINKEDIN_CLIENT_ID: "l", LINKEDIN_CLIENT_SECRET: "s" })).toThrow(
      /PUBLIC_BASE_URL/,
    );
  });
});

describe("loadConfig: TikTok", () => {
  const base = { ...valid, PUBLIC_BASE_URL: "https://social.example.com" };

  it("is optional", () => {
    expect(loadConfig(valid).tiktok).toBeUndefined();
  });

  it("reads TikTok credentials", () => {
    expect(loadConfig({ ...base, TIKTOK_CLIENT_KEY: "tk", TIKTOK_CLIENT_SECRET: "ts" })).toMatchObject({
      tiktok: { clientKey: "tk", clientSecret: "ts" },
    });
  });

  it("needs key and secret together", () => {
    expect(() => loadConfig({ ...base, TIKTOK_CLIENT_KEY: "tk" })).toThrow(
      /TIKTOK_CLIENT_KEY and TIKTOK_CLIENT_SECRET/,
    );
    expect(() => loadConfig({ ...base, TIKTOK_CLIENT_SECRET: "ts" })).toThrow(
      /TIKTOK_CLIENT_KEY and TIKTOK_CLIENT_SECRET/,
    );
  });

  it("needs the public URL", () => {
    expect(() => loadConfig({ ...valid, TIKTOK_CLIENT_KEY: "tk", TIKTOK_CLIENT_SECRET: "ts" })).toThrow(
      /PUBLIC_BASE_URL/,
    );
  });
});

describe("loadConfig: Facebook", () => {
  const base = { ...valid, PUBLIC_BASE_URL: "https://social.example.com" };

  it("is optional", () => {
    expect(loadConfig(valid).facebook).toBeUndefined();
  });

  it("reads Facebook credentials", () => {
    expect(loadConfig({ ...base, FACEBOOK_APP_ID: "fb", FACEBOOK_APP_SECRET: "fs" })).toMatchObject({
      facebook: { appId: "fb", appSecret: "fs" },
    });
  });

  it("needs appId and appSecret together", () => {
    expect(() => loadConfig({ ...base, FACEBOOK_APP_ID: "fb" })).toThrow(/FACEBOOK_APP_ID and FACEBOOK_APP_SECRET/);
    expect(() => loadConfig({ ...base, FACEBOOK_APP_SECRET: "fs" })).toThrow(/FACEBOOK_APP_ID and FACEBOOK_APP_SECRET/);
  });

  it("needs the public URL", () => {
    expect(() => loadConfig({ ...valid, FACEBOOK_APP_ID: "fb", FACEBOOK_APP_SECRET: "fs" })).toThrow(/PUBLIC_BASE_URL/);
  });
});

describe("loadConfig: Threads", () => {
  const base = { ...valid, PUBLIC_BASE_URL: "https://social.example.com" };

  it("is optional", () => {
    expect(loadConfig(valid).threads).toBeUndefined();
  });

  it("reads Threads credentials", () => {
    expect(loadConfig({ ...base, THREADS_APP_ID: "th", THREADS_APP_SECRET: "ts" })).toMatchObject({
      threads: { appId: "th", appSecret: "ts" },
    });
  });

  it("needs appId and appSecret together and PUBLIC_BASE_URL", () => {
    expect(() => loadConfig({ ...base, THREADS_APP_ID: "th" })).toThrow(/THREADS_APP_ID and THREADS_APP_SECRET/);
    expect(() => loadConfig({ ...valid, THREADS_APP_ID: "th", THREADS_APP_SECRET: "ts" })).toThrow(/PUBLIC_BASE_URL/);
  });
});
