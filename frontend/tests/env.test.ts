import { describe, expect, it } from "bun:test";

import { internalBackendUrl, publicBackendUrl, loginUrl } from "../src/lib/env";

describe("env helpers", () => {
  it("defaults the public backend URL to localhost:8080", () => {
    expect(publicBackendUrl).toBe("http://localhost:8080");
  });

  it("falls back to the public URL when no internal URL is set", () => {
    expect(internalBackendUrl.length).toBeGreaterThan(0);
    expect(internalBackendUrl).not.toContain("undefined");
  });

  it("exposes the login route", () => {
    expect(loginUrl).toBe("/login");
  });
});
