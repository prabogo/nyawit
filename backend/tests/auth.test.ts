import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import {
  SignJWT,
  exportJWK,
  generateKeyPair,
  type CryptoKey,
} from "jose";

import { createApp } from "../src/app";


const CLIENT_ID = "test-client-id";
const KID = "test-key";

let privateKey: CryptoKey;
let publicJwk: Record<string, unknown>;
let provider: ReturnType<typeof Bun.serve> | null = null;
let app: ReturnType<typeof createApp>["app"];
let issuerUrl: string;

beforeAll(async () => {
  const pair = await generateKeyPair("RS256", { extractable: true });
  privateKey = pair.privateKey;
  publicJwk = { ...(await exportJWK(pair.publicKey)), kid: KID, alg: "RS256", use: "sig" };

  provider = Bun.serve({
    port: 0,
    fetch: async (request) => {
      const { pathname } = new URL(request.url);

      if (pathname.endsWith("/.well-known/openid-configuration")) {
        return Response.json({
          issuer: issuerUrl,
          jwks_uri: `${issuerUrl}jwks/`,
        });
      }

      if (pathname.endsWith("/jwks/")) {
        return Response.json({ keys: [publicJwk] });
      }

      return new Response("not found", { status: 404 });
    },
  });

  issuerUrl = `http://127.0.0.1:${provider.port}/application/o/nyawit/`;

  process.env.NODE_ENV = "test";
  process.env.OIDC_ISSUER = issuerUrl;
  process.env.OIDC_CLIENT_ID = CLIENT_ID;
  process.env.CORS_ORIGINS = "http://localhost:3000";
  // The repository `.env` sets a container-network JWKS URL that is unreachable
  // from the test process; dropping it lets the verifier use discovery here.
  delete process.env.OIDC_JWKS_URL;
  process.env.DATABASE_URL =
    process.env.TEST_DATABASE_URL ?? "postgres://nyawit:nyawit@127.0.0.1:5432/nyawit";

  ({ app } = createApp());
});

afterAll(() => {
  void provider?.stop(true);
});

async function makeToken(
  claims: Record<string, unknown> = {},
  overrides: { issuer?: string; audience?: string; expiresIn?: string } = {},
): Promise<string> {
  return new SignJWT({
    preferred_username: "alice",
    email: "alice@example.com",
    name: "Alice Example",
    groups: ["nyawit-admins"],
    ...claims,
  })
    .setProtectedHeader({ alg: "RS256", kid: KID })
    .setIssuer(overrides.issuer ?? issuerUrl)
    .setAudience(overrides.audience ?? CLIENT_ID)
    .setSubject("user-123")
    .setIssuedAt()
    .setExpirationTime(overrides.expiresIn ?? "5m")
    .sign(privateKey);
}

describe("health", () => {
  it("is reachable without a token", async () => {
    const response = await app.request("/health");
    expect(response.status).toBe(200);

    const body = (await response.json()) as { status: string; service: string };
    expect(body.status).toBe("ok");
    expect(body.service).toBe("nyawit-backend");
  });

  it("echoes a caller-supplied request id", async () => {
    const response = await app.request("/health", {
      headers: { "x-request-id": "trace-abc" },
    });
    expect(response.headers.get("x-request-id")).toBe("trace-abc");
  });

  it("reports ready/degraded from the database probe", async () => {
    const response = await app.request("/ready");
    expect([200, 503]).toContain(response.status);

    const body = (await response.json()) as { checks?: { database?: string } };
    expect(["ok", "unreachable"]).toContain(body.checks?.database ?? "ok");
  });
});

describe("authentication", () => {
  it("rejects a request without a token", async () => {
    const response = await app.request("/api/me");
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toContain("Bearer");
  });

  it("rejects a non-Bearer scheme", async () => {
    const response = await app.request("/api/me", {
      headers: { authorization: "Basic dXNlcjpwYXNz" },
    });
    expect(response.status).toBe(401);
  });

  it("rejects a token signed by another key", async () => {
    const rogue = await generateKeyPair("RS256");
    const forged = await new SignJWT({})
      .setProtectedHeader({ alg: "RS256", kid: KID })
      .setIssuer(issuerUrl)
      .setAudience(CLIENT_ID)
      .setSubject("attacker")
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(rogue.privateKey);

    const response = await app.request("/api/me", {
      headers: { authorization: `Bearer ${forged}` },
    });
    expect(response.status).toBe(401);
  });

  it("rejects an expired token with a token_expired reason", async () => {
    const expired = await makeToken({}, { expiresIn: "-1m" });
    const response = await app.request("/api/me", {
      headers: { authorization: `Bearer ${expired}` },
    });
    expect(response.status).toBe(401);

    const body = (await response.json()) as { reason: string };
    expect(body.reason).toBe("token_expired");
  });

  it("reports a missing JWKS key as unknown_signing_key", async () => {
    const unknownKid = await new SignJWT({})
      .setProtectedHeader({ alg: "RS256", kid: "rotated-away" })
      .setIssuer(issuerUrl)
      .setAudience(CLIENT_ID)
      .setSubject("alice")
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(privateKey);

    const response = await app.request("/api/me", {
      headers: { authorization: `Bearer ${unknownKid}` },
    });
    expect(response.status).toBe(401);

    const body = (await response.json()) as { reason: string };
    expect(body.reason).toBe("unknown_signing_key");
  });

  it("rejects a token from a different issuer", async () => {
    const token = await makeToken({}, { issuer: "https://evil.example.com/" });
    const response = await app.request("/api/me", {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(response.status).toBe(401);
  });

  it("accepts a valid token and returns the mapped identity", async () => {
    const token = await makeToken();
    const response = await app.request("/api/me", {
      headers: { authorization: `Bearer ${token}` },
    });

    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      subject: "user-123",
      username: "alice",
      email: "alice@example.com",
      name: "Alice Example",
      groups: ["nyawit-admins"],
    });
  });
});

describe("authorization", () => {
  it("allows members of the portal group on every guarded route", async () => {
    const token = await makeToken({ groups: ["nyawit-admins"] });

    for (const path of ["/api/me", "/api/admin/ping"]) {
      const response = await app.request(path, {
        headers: { authorization: `Bearer ${token}` },
      });
      expect(response.status).toBe(200);
    }
  });

  it("denies users outside the portal group", async () => {
    const token = await makeToken({ groups: ["nyawit-testers"] });

    const response = await app.request("/api/admin/ping", {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(response.status).toBe(403);

    const body = (await response.json()) as { reason: string };
    expect(body.reason).toBe("not_a_portal_member");
  });

  it("denies portal non-members on /api/me too, not just admin routes", async () => {
    const token = await makeToken({ groups: ["nyawit-testers"] });

    const response = await app.request("/api/me", {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(response.status).toBe(403);

    const body = (await response.json()) as { reason: string };
    expect(body.reason).toBe("not_a_portal_member");
  });

  it("denies users with no groups claim", async () => {
    const token = await makeToken({ groups: undefined });
    const response = await app.request("/api/admin/ping", {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(response.status).toBe(403);
  });

  it("keeps health probes reachable without a token", async () => {
    const response = await app.request("/health");
    expect(response.status).toBe(200);
  });
});

describe("mcp", () => {
  async function mcpRequest(payload: unknown, token?: string) {
    return app.request("/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(payload),
    });
  }

  it("requires a bearer token", async () => {
    const response = await mcpRequest({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "test", version: "1" },
      },
    });
    expect(response.status).toBe(401);
  });

  it("initializes for a portal member and lists the management tools", async () => {
    const token = await makeToken();

    const init = await mcpRequest(
      {
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-06-18",
          capabilities: {},
          clientInfo: { name: "test", version: "1" },
        },
      },
      token,
    );
    expect(init.status).toBe(200);

    const list = await mcpRequest(
      { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} },
      token,
    );
    expect(list.status).toBe(200);

    const body = (await list.json()) as {
      result?: { tools?: { name: string }[] };
    };
    const names = body.result?.tools?.map((tool) => tool.name) ?? [];
    expect(names).toContain("list_suites");
    expect(names).toContain("create_spec");
    expect(names).toContain("update_flow");
    expect(names).toContain("run_spec");
    expect(names).toContain("run_flow");
  });

  it("rejects a portal non-member", async () => {
    const token = await makeToken({ groups: ["nyawit-testers"] });
    const response = await mcpRequest(
      { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} },
      token,
    );
    expect(response.status).toBe(403);
  });

  it("answers 405 to a non-POST request", async () => {
    const token = await makeToken();
    const response = await app.request("/mcp", {
      method: "GET",
      headers: { authorization: `Bearer ${token}` },
    });
    expect(response.status).toBe(405);
  });
});

describe("errors", () => {
  it("returns problem details for unknown routes", async () => {
    const response = await app.request("/api/nope");
    expect(response.status).toBe(404);

    const body = (await response.json()) as { status: number; title: string };
    expect(body.status).toBe(404);
    expect(body.title).toBe("Not Found");
  });
});
