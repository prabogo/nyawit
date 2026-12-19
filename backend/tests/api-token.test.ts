import { afterAll, beforeAll, describe, expect, it } from "bun:test";

import { createDatabase, migrate, type Database } from "../src/db/client";
import {
  API_TOKEN_PREFIX,
  createApiTokenStore,
  hashApiToken,
  mintApiTokenSecret,
  type ApiToken,
} from "../src/lib/api-token-store";
import { createCredentialVerifier } from "../src/lib/credential";
import { AuthError } from "../src/types";

describe("API token secrets", () => {
  it("mints a prefixed, random-looking secret", () => {
    const first = mintApiTokenSecret();
    const second = mintApiTokenSecret();

    expect(first.startsWith(API_TOKEN_PREFIX)).toBe(true);
    expect(second.startsWith(API_TOKEN_PREFIX)).toBe(true);
    expect(first).not.toBe(second);
  });

  it("hashes deterministically without keeping the secret", () => {
    const secret = "nyawit_mcp_example";
    expect(hashApiToken(secret)).toBe(hashApiToken(secret));
    expect(hashApiToken(secret)).not.toContain(secret);
    expect(hashApiToken(secret)).toHaveLength(64);
  });
});

describe("credential verifier", () => {
  const record: ApiToken = {
    id: "tok_1",
    name: "ci-agent",
    prefix: "nyawit_mcp_abcd123",
    ownerSubject: "user-1",
    ownerUsername: "alice",
    createdBy: "user-1",
    createdAt: new Date().toISOString(),
    lastUsedAt: null,
    revokedAt: null,
  };

  it("maps a portal token to its owner and portal access", async () => {
    const verify = createCredentialVerifier(
      async () => {
        throw new Error("JWT path must not run for a portal token");
      },
      { verifyToken: async () => record },
    );

    const user = await verify(`${API_TOKEN_PREFIX}secret`);
    expect(user.subject).toBe("user-1");
    expect(user.authMethod).toBe("api_token");
    expect(user.portalMember).toBe(true);
    expect(user.claims.auth_method).toBe("api_token");
  });

  it("falls through to the OIDC verifier for a JWT", async () => {
    const verify = createCredentialVerifier(
      async () => ({
        subject: "user-2",
        groups: ["nyawit-admins"],
        claims: {},
      }),
      {
        verifyToken: async () => {
          throw new Error("portal token path must not run for a JWT");
        },
      },
    );

    const user = await verify("header.payload.signature");
    expect(user.subject).toBe("user-2");
    expect(user.authMethod).toBeUndefined();
  });

  it("rejects an unknown portal token", async () => {
    const verify = createCredentialVerifier(
      async () => {
        throw new Error("unreachable");
      },
      { verifyToken: async () => null },
    );

    // eslint-disable-next-line @typescript-eslint/await-thenable
    await expect(verify(`${API_TOKEN_PREFIX}unknown`)).rejects.toBeInstanceOf(AuthError);
  });
});

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DATABASE_URL)("API token store (real PostgreSQL)", () => {
  let db: Database;
  let store: ReturnType<typeof createApiTokenStore>;

  beforeAll(async () => {
    db = createDatabase({
      url: TEST_DATABASE_URL!,
      maxConnections: 4,
      connectionTimeoutSeconds: 10,
    });
    await migrate(db);
    store = createApiTokenStore(db);
  });

  afterAll(async () => {
    await db.close({ timeout: 5 });
  });

  it("creates a token, verifies it, then refuses it after revocation", async () => {
    const created = await store.createToken({
      name: `test-${crypto.randomUUID().slice(0, 8)}`,
      ownerSubject: "user-1",
      ownerUsername: "alice",
      createdBy: "user-1",
    });

    expect(created.secret.startsWith(API_TOKEN_PREFIX)).toBe(true);
    expect(created.token.prefix).toBe(created.secret.slice(0, API_TOKEN_PREFIX.length + 7));

    const verified = await store.verifyToken(created.secret);
    expect(verified?.id).toBe(created.token.id);
    expect(verified?.ownerSubject).toBe("user-1");

    expect(await store.revokeToken(created.token.id)).toBe(true);
    expect(await store.verifyToken(created.secret)).toBeNull();

    const listed = await store.listTokens();
    expect(listed.find((token) => token.id === created.token.id)?.revokedAt).not.toBeNull();
  });

  it("does not verify an arbitrary secret", async () => {
    expect(await store.verifyToken("nyawit_mcp_not-a-real-token")).toBeNull();
  });
});
