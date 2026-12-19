import { describe, expect, it } from "bun:test";

import {
  loadEnv,
  normaliseIssuer,
  parseOrigins,
  toAuthConfig,
  toDatabaseConfig,
  toScreenshotConfig,
} from "../src/config";
import { parseGroups, resolvePortalGroups } from "../src/lib/groups";

const base = {
  OIDC_ISSUER: "https://sso.example.com/application/o/nyawit/",
  OIDC_CLIENT_ID: "client-abc",
  DATABASE_URL: "postgres://nyawit:nyawit@127.0.0.1:5432/nyawit",
};

describe("loadEnv", () => {
  it("applies sensible defaults", () => {
    const env = loadEnv(base);
    expect(env.PORT).toBe(8080);
    expect(env.HOST).toBe("0.0.0.0");
    expect(env.NODE_ENV).toBe("development");
    expect(env.OIDC_CLOCK_TOLERANCE_SECONDS).toBe(5);
    expect(env.SCREENSHOTS_DIR).toBe("/data/screenshots");
    expect(toScreenshotConfig(env)).toEqual({ dir: "/data/screenshots" });
    expect(env.CONTRACTS_ENFORCE).toBe("enforce");
    expect(env.MOCKUPS_DIR).toBe("/data/mockups");
    expect(env.MOCKUP_PUBLIC_URL).toBe("http://localhost:8081");
  });

  it("coerces numeric strings", () => {
    const env = loadEnv({ ...base, PORT: "9090" });
    expect(env.PORT).toBe(9090);
  });

  it("rejects a missing issuer", () => {
    expect(() =>
      loadEnv({ OIDC_CLIENT_ID: "x", DATABASE_URL: base.DATABASE_URL }),
    ).toThrow(/OIDC_ISSUER/);
  });

  it("rejects a missing client id", () => {
    expect(() =>
      loadEnv({
        OIDC_ISSUER: base.OIDC_ISSUER,
        DATABASE_URL: base.DATABASE_URL,
      }),
    ).toThrow(/OIDC_CLIENT_ID/);
  });

  it("rejects a missing database url", () => {
    expect(() => loadEnv(base as NodeJS.ProcessEnv)).not.toThrow();
    expect(() =>
      loadEnv({ OIDC_ISSUER: base.OIDC_ISSUER, OIDC_CLIENT_ID: "x" }),
    ).toThrow(/DATABASE_URL/);
  });

  it("rejects a non-URL issuer", () => {
    expect(() =>
      loadEnv({ ...base, OIDC_ISSUER: "not-a-url" }),
    ).toThrow(/OIDC_ISSUER/);
  });
});

describe("normaliseIssuer", () => {
  it("ensures exactly one trailing slash", () => {
    expect(normaliseIssuer("https://idp.example.com/application/o/app")).toBe(
      "https://idp.example.com/application/o/app/",
    );
    expect(normaliseIssuer("https://idp.example.com/application/o/app///")).toBe(
      "https://idp.example.com/application/o/app/",
    );
  });
});

describe("parseOrigins", () => {
  it("splits, trims and drops empty entries", () => {
    expect(parseOrigins("http://a.test, http://b.test ,").valueOf()).toEqual([
      "http://a.test",
      "http://b.test",
    ]);
  });
});

describe("toAuthConfig", () => {
  it("defaults the audience to the client id", () => {
    const config = toAuthConfig(loadEnv(base));
    expect(config.audience).toBe("client-abc");
    expect(config.issuer).toBe("https://sso.example.com/application/o/nyawit/");
  });

  it("honours an explicit audience", () => {
    const config = toAuthConfig(
      loadEnv({ ...base, OIDC_AUDIENCE: "other-audience" }),
    );
    expect(config.audience).toBe("other-audience");
  });

  it("disables the audience check when set to an empty string", () => {
    const config = toAuthConfig(loadEnv({ ...base, OIDC_AUDIENCE: "" }));
    expect(config.audience).toBeUndefined();
  });

  it("carries an explicit JWKS URL for the container network", () => {
    const config = toAuthConfig(
      loadEnv({
        ...base,
        OIDC_JWKS_URL: "http://authentik-server:9000/application/o/nyawit/jwks/",
      }),
    );
    expect(config.jwksUrl).toBe(
      "http://authentik-server:9000/application/o/nyawit/jwks/",
    );
  });

  it("exposes the issuer as a parsed URL for discovery", () => {
    const config = toAuthConfig(loadEnv(base));
    expect(config.issuerUrl.hostname).toBe("sso.example.com");
  });
});

describe("toDatabaseConfig", () => {
  it("uses named prepared statements by default", () => {
    expect(toDatabaseConfig(loadEnv(base)).prepare).toBe(true);
  });

  it("can disable prepared statements for PGlite", () => {
    expect(
      toDatabaseConfig(loadEnv({ ...base, DATABASE_PREPARE: "false" })).prepare,
    ).toBe(false);
  });
});

describe("portal groups", () => {
  it("splits a comma-separated list and trims entries", () => {
    expect(parseGroups("nyawit-admins, qa-leads ,")).toEqual([
      "nyawit-admins",
      "qa-leads",
    ]);
  });

  it("defaults to nyawit-admins when unset", () => {
    expect(resolvePortalGroups(undefined)).toEqual(["nyawit-admins"]);
  });

  it("falls back to the default for a blank value", () => {
    expect(resolvePortalGroups("")).toEqual(["nyawit-admins"]);
    expect(resolvePortalGroups("  ,  ")).toEqual(["nyawit-admins"]);
  });

  it("honours a configured group list", () => {
    expect(resolvePortalGroups("qa-leads,nyawit-admins")).toEqual([
      "qa-leads",
      "nyawit-admins",
    ]);
  });
});
