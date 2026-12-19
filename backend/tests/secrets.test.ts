import { describe, expect, it } from "bun:test";

import { loadEnv, toSecretsConfig } from "../src/config";
import { REDACTED } from "../src/lib/redaction";
import {
  isSecretEnvelope,
  maskEnv,
  maskStoredEnv,
  maskStoredEnvByEnvironment,
  parseStoredEnv,
} from "../src/lib/secret-env";
import { parseEnvMap } from "../src/lib/env-layers";

const base = {
  OIDC_ISSUER: "https://sso.example.com/application/o/nyawit/",
  OIDC_CLIENT_ID: "client-abc",
  DATABASE_URL: "postgres://nyawit:nyawit@127.0.0.1:5432/nyawit",
};

describe("secret env at rest", () => {
  it("recognises the explicit secret envelope flag", () => {
    const envelope = {
      secret: true as const,
      alg: "aes-256-gcm" as const,
      kid: "sdek_1",
      iv: "iv",
      tag: "tag",
      data: "data",
    };
    expect(isSecretEnvelope(envelope)).toBe(true);
    expect(isSecretEnvelope({ secret: false, data: "x" })).toBe(false);
    expect(isSecretEnvelope("plain")).toBe(false);
  });

  it("masks sensitive keys and encrypted values while keeping ordinary values", () => {
    const masked = maskStoredEnv({
      tenant_id: "t1",
      API_TOKEN: "plaintext-legacy",
      password: "",
      wrapped: {
        secret: true,
        alg: "aes-256-gcm",
        kid: "sdek_1",
        iv: "iv",
        tag: "tag",
        data: "data",
      },
    });

    expect(masked).toEqual({
      tenant_id: "t1",
      API_TOKEN: REDACTED,
      password: "",
      wrapped: REDACTED,
    });
  });

  it("masks every environment override", () => {
    expect(
      maskStoredEnvByEnvironment({
        staging: { API_TOKEN: "secret", tenant_id: "qa" },
      }),
    ).toEqual({
      staging: { API_TOKEN: REDACTED, tenant_id: "qa" },
    });
  });

  it("masks env maps by the shared policy", () => {
    expect(maskEnv({ URL: "https://x", PASSWORD: "p", EMPTY_TOKEN: "" })).toEqual({
      URL: "https://x",
      PASSWORD: REDACTED,
      EMPTY_TOKEN: "",
    });
  });

  it("parses stored envelopes to the redacted marker", () => {
    expect(
      parseEnvMap({
        API_TOKEN: {
          secret: true,
          alg: "aes-256-gcm",
          kid: "sdek_1",
          iv: "iv",
          tag: "tag",
          data: "data",
        },
        tenant_id: "t1",
      }),
    ).toEqual({ API_TOKEN: REDACTED, tenant_id: "t1" });
  });

  it("keeps envelopes as values when parsing stored rows", () => {
    const stored = parseStoredEnv({
      API_TOKEN: {
        secret: true,
        alg: "aes-256-gcm",
        kid: "sdek_1",
        iv: "iv",
        tag: "tag",
        data: "data",
      },
    });
    expect(isSecretEnvelope(stored.API_TOKEN)).toBe(true);
  });
});

describe("secrets configuration", () => {
  it("defaults to a local KEK and carries age options", () => {
    const defaults = toSecretsConfig(loadEnv(base));
    expect(defaults.provider).toBe("local");
    expect(defaults.keyId).toBe("default");

    const age = toSecretsConfig(
      loadEnv({
        ...base,
        SECRETS_KEK_PROVIDER: "age",
        SECRETS_MASTER_KEY_ID: "k1",
        SECRETS_AGE_RECIPIENT: "age1example",
        SECRETS_AGE_IDENTITY_FILE: "/tmp/age.key",
      }),
    );
    expect(age.provider).toBe("age");
    expect(age.keyId).toBe("k1");
    expect(age.ageRecipient).toBe("age1example");
    expect(age.ageIdentityFile).toBe("/tmp/age.key");
  });
});
