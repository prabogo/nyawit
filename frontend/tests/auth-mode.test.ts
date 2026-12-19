import { describe, expect, it } from "bun:test";

import { isLocalAuthMode, LOCAL_DEFAULT_USERNAME } from "../src/lib/auth-mode";

describe("auth mode", () => {
  it("defaults to OIDC when unset", () => {
    expect(isLocalAuthMode({})).toBe(false);
  });

  it("recognises the desktop local mode", () => {
    expect(isLocalAuthMode({ AUTH_MODE: "local" })).toBe(
      true,
    );
  });

  it("does not treat any other value as local", () => {
    expect(isLocalAuthMode({ AUTH_MODE: "oidc" })).toBe(
      false,
    );
    expect(isLocalAuthMode({ AUTH_MODE: "OFF" })).toBe(
      false,
    );
  });

  it("provides a stable default display name", () => {
    expect(LOCAL_DEFAULT_USERNAME).toBe("Local user");
  });
});
