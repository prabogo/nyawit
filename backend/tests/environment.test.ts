import { describe, expect, it } from "bun:test";

import { createApp } from "../src/app";
import { loadEnv } from "../src/config";
import {
  DEFAULT_ENVIRONMENT_KEY,
  DEFAULT_ENVIRONMENTS,
  isEnvironmentKey,
  normaliseEnvironmentKey,
} from "../src/lib/environment";
import {
  baseUrlForEnvironment,
  envForEnvironment,
  parseBaseUrlByEnvironment,
  parseEnvByEnvironment,
  parseEnvMap,
} from "../src/lib/env-layers";

describe("environments", () => {
  it("ships Dev, Staging and Prod with Dev as the default", () => {
    expect(DEFAULT_ENVIRONMENTS.map((environment) => environment.key)).toEqual([
      "dev",
      "staging",
      "prod",
    ]);
    expect(DEFAULT_ENVIRONMENT_KEY).toBe("dev");
    expect(
      DEFAULT_ENVIRONMENTS.filter((environment) => environment.isDefault).map(
        (environment) => environment.key,
      ),
    ).toEqual(["dev"]);
  });

  it("normalises a custom key into a slug", () => {
    expect(normaliseEnvironmentKey("  Pre Prod! ")).toBe("pre-prod");
    expect(isEnvironmentKey(normaliseEnvironmentKey("Sandbox 2"))).toBe(true);
    expect(isEnvironmentKey("-bad")).toBe(false);
  });
});

describe("environment routes", () => {
  it("mounts the collection under /api/environments", () => {
    const env = loadEnv({
      AUTH_MODE: "local",
      LOCAL_AUTH_TOKEN: "local-test-token-0123456789",
      DATABASE_URL: "postgres://nyawit:nyawit@127.0.0.1:5432/nyawit",
    });
    const { app } = createApp({ env });
    const routes = app.routes.map((route) => `${route.method} ${route.path}`);

    expect(routes).toContain("GET /api/environments");
    expect(routes).toContain("POST /api/environments");
    expect(routes).toContain("PATCH /api/environments/:environmentId");
    expect(routes).toContain("DELETE /api/environments/:environmentId");
  });
});

describe("per-environment env", () => {
  it("parses maps keyed by environment", () => {
    expect(
      parseEnvByEnvironment({
        staging: { BASE_URL: "https://staging.example", flag: true },
        prod: { BASE_URL: "https://example.com" },
      }),
    ).toEqual({
      staging: { BASE_URL: "https://staging.example", flag: "true" },
      prod: { BASE_URL: "https://example.com" },
    });
  });

  it("drops non-object entries instead of inventing environments", () => {
    expect(parseEnvByEnvironment({ staging: { A: "1" }, prod: "nope" })).toEqual({
      staging: { A: "1" },
    });
    expect(parseEnvByEnvironment(null)).toEqual({});
  });

  it("lets the selected environment override the shared values", () => {
    const shared = parseEnvMap({ BASE_URL: "https://dev.example", tenant: "t1" });
    const byEnvironment = parseEnvByEnvironment({
      staging: { BASE_URL: "https://staging.example" },
      prod: { BASE_URL: "https://example.com", tenant: "prod" },
    });

    expect(envForEnvironment(shared, byEnvironment, "staging")).toEqual({
      BASE_URL: "https://staging.example",
      tenant: "t1",
    });
    expect(envForEnvironment(shared, byEnvironment, "prod")).toEqual({
      BASE_URL: "https://example.com",
      tenant: "prod",
    });
    expect(envForEnvironment(shared, byEnvironment, "sandbox")).toEqual({
      BASE_URL: "https://dev.example",
      tenant: "t1",
    });
  });
});

describe("per-environment base URLs", () => {
  it("drops blank overrides and trims the rest", () => {
    expect(
      parseBaseUrlByEnvironment({
        staging: " https://staging.example ",
        prod: "https://example.com",
        sandbox: "   ",
        broken: 42,
      }),
    ).toEqual({
      staging: "https://staging.example",
      prod: "https://example.com",
    });
  });

  it("picks the environment override over the shared base URL", () => {
    expect(
      baseUrlForEnvironment(
        "https://dev.example",
        { staging: "https://staging.example" },
        "staging",
      ),
    ).toBe("https://staging.example");
    expect(
      baseUrlForEnvironment(
        "https://dev.example",
        { staging: "https://staging.example" },
        "prod",
      ),
    ).toBe("https://dev.example");
    expect(baseUrlForEnvironment(null, null, "dev")).toBeNull();
  });
});