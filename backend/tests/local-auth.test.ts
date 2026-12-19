import { describe, expect, it } from "bun:test";

import { createApp } from "../src/app";
import { loadEnv } from "../src/config";

const TOKEN = "local-test-token-0123456789";

function localEnv(overrides: Record<string, string> = {}) {
  return loadEnv({
    AUTH_MODE: "local",
    LOCAL_AUTH_TOKEN: TOKEN,
    DATABASE_URL: "postgres://nyawit:nyawit@127.0.0.1:5432/nyawit",
    ...overrides,
  });
}

describe("local auth mode", () => {
  it("boots without any OIDC configuration", () => {
    const env = localEnv();
    expect(env.AUTH_MODE).toBe("local");
    expect(env.OIDC_ISSUER).toBeUndefined();
    expect(env.LOCAL_USERNAME).toBe("Local user");
  });

  it("requires a local token", () => {
    expect(() =>
      loadEnv({
        AUTH_MODE: "local",
        DATABASE_URL: "postgres://nyawit:nyawit@127.0.0.1:5432/nyawit",
      }),
    ).toThrow(/LOCAL_AUTH_TOKEN/);
  });

  it("accepts the shell token and reports the local identity", async () => {
    const { app } = createApp({ env: localEnv() });

    const response = await app.request("/api/me", {
      headers: { authorization: `Bearer ${TOKEN}` },
    });

    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      subject: "local",
      username: "Local user",
      groups: [],
    });
  });

  it("allows local calls on guarded admin routes", async () => {
    const { app } = createApp({ env: localEnv() });

    const response = await app.request("/api/admin/ping", {
      headers: { authorization: `Bearer ${TOKEN}` },
    });
    expect(response.status).toBe(200);
  });

  it("rejects a wrong local token", async () => {
    const { app } = createApp({ env: localEnv() });

    const response = await app.request("/api/me", {
      headers: { authorization: "Bearer not-the-token" },
    });
    expect(response.status).toBe(401);
  });

  it("rejects a missing token", async () => {
    const { app } = createApp({ env: localEnv() });

    const response = await app.request("/api/me");
    expect(response.status).toBe(401);
  });

  it("uses the configured display name", async () => {
    const { app } = createApp({
      env: localEnv({ LOCAL_USERNAME: "Desktop QA" }),
    });

    const response = await app.request("/api/me", {
      headers: { authorization: `Bearer ${TOKEN}` },
    });
    const body = (await response.json()) as { username: string };
    expect(body.username).toBe("Desktop QA");
  });
});
