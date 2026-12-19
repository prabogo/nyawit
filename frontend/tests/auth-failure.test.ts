import { describe, expect, it } from "bun:test";

import {
  AUTHENTICATION_FAILURE_REASONS,
  isAuthenticationFailure,
  readBackendProblem,
} from "../src/lib/auth-failure";

describe("isAuthenticationFailure", () => {
  it("treats any 401 as an authentication failure", () => {
    expect(isAuthenticationFailure(401)).toBe(true);
    expect(isAuthenticationFailure(401, "anything")).toBe(true);
  });

  it("treats the known reason codes as authentication failures", () => {
    for (const reason of AUTHENTICATION_FAILURE_REASONS) {
      expect(isAuthenticationFailure(500, reason)).toBe(true);
    }
  });

  it("does not treat authorization or other failures as authentication failures", () => {
    expect(isAuthenticationFailure(403, "not_a_portal_member")).toBe(false);
    expect(isAuthenticationFailure(404, "not_found")).toBe(false);
    expect(isAuthenticationFailure(undefined, undefined)).toBe(false);
  });

  it("covers the JWKS rotation and expiry reasons", () => {
    expect(AUTHENTICATION_FAILURE_REASONS).toContain("unknown_signing_key");
    expect(AUTHENTICATION_FAILURE_REASONS).toContain("token_expired");
  });
});

describe("readBackendProblem", () => {
  it("reads the detail and reason from a problem response", async () => {
    const response = Response.json(
      {
        detail: "no applicable key found in the JSON Web Key Set",
        reason: "unknown_signing_key",
      },
      { status: 401 },
    );

    await expect(readBackendProblem(response)).resolves.toEqual({
      detail: "no applicable key found in the JSON Web Key Set",
      reason: "unknown_signing_key",
    });
  });

  it("returns an empty problem when the body is not JSON", async () => {
    const response = new Response("Unauthorized", { status: 401 });

    await expect(readBackendProblem(response)).resolves.toEqual({
      detail: undefined,
      reason: undefined,
    });
  });
});