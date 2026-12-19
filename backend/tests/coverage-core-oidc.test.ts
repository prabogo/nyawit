import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import {
  SignJWT,
  exportJWK,
  generateKeyPair,
  type CryptoKey,
} from "jose";

import { liveViewUrl, loadEnv, toAuthConfig } from "../src/config";
import { createTokenVerifier } from "../src/oidc";
import { AuthError } from "../src/types";

const CLIENT_ID = "test-client-id";
const KID = "oidc-key";

let privateKey: CryptoKey;
let publicJwk: Record<string, unknown>;
let provider: ReturnType<typeof Bun.serve>;
let baseUrl: string;
let retryCount = 0;

async function token(
  claims: Record<string, unknown> = {},
  options: {
    issuer: string;
    audience?: string;
    subject?: string | null;
    expiresIn?: string;
  },
): Promise<string> {
  const jwt = new SignJWT({
    preferred_username: "alice",
    email: "alice@example.com",
    name: "Alice",
    groups: ["nyawit-admins"],
    ...claims,
  })
    .setProtectedHeader({ alg: "RS256", kid: KID })
    .setIssuer(options.issuer)
    .setAudience(options.audience ?? CLIENT_ID)
    .setIssuedAt()
    .setExpirationTime(options.expiresIn ?? "5m");
  if (options.subject !== null) {
    jwt.setSubject(options.subject ?? "user-1");
  }
  return jwt.sign(privateKey);
}

function verifierFor(issuerSuffix: string, extra: Record<string, string> = {}) {
  return createTokenVerifier(
    toAuthConfig(
      loadEnv({
        OIDC_ISSUER: `${baseUrl}${issuerSuffix}`,
        OIDC_CLIENT_ID: CLIENT_ID,
        DATABASE_URL: "postgres://nyawit:nyawit@127.0.0.1:5432/nyawit",
        ...extra,
      }),
    ),
  );
}

async function authReason(promise: Promise<unknown>): Promise<AuthError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(AuthError);
    return error as AuthError;
  }
  throw new Error("expected authentication to fail");
}

beforeAll(async () => {
  retryCount = 0;
  const pair = await generateKeyPair("RS256", { extractable: true });
  privateKey = pair.privateKey;
  publicJwk = {
    ...(await exportJWK(pair.publicKey)),
    kid: KID,
    alg: "RS256",
    use: "sig",
  };

  provider = Bun.serve({
    port: 0,
    fetch: (request) => {
      const url = new URL(request.url);
      const origin = url.origin;
      const path = url.pathname;

      if (path === "/good/.well-known/openid-configuration") {
        return Response.json({
          issuer: `${origin}/good`,
          jwks_uri: `${origin}/good/jwks`,
        });
      }
      if (path === "/good/jwks" || path === "/direct-jwks") {
        return Response.json({ keys: [publicJwk] });
      }
      if (path === "/failstatus/.well-known/openid-configuration") {
        return new Response("unavailable", { status: 503 });
      }
      if (path === "/nojwks/.well-known/openid-configuration") {
        return Response.json({ issuer: `${origin}/nojwks/` });
      }
      if (path === "/wrongissuer/.well-known/openid-configuration") {
        return Response.json({
          issuer: `${origin}/somewhere-else/`,
          jwks_uri: `${origin}/good/jwks`,
        });
      }
      if (path === "/retry/.well-known/openid-configuration") {
        retryCount += 1;
        if (retryCount === 1) {
          return new Response("try again", { status: 503 });
        }
        return Response.json({
          issuer: `${origin}/retry/`,
          jwks_uri: `${origin}/direct-jwks`,
        });
      }
      if (path === "/invalidjwks/.well-known/openid-configuration") {
        return Response.json({
          issuer: `${origin}/invalidjwks/`,
          jwks_uri: `${origin}/invalidjwks/jwks`,
        });
      }
      if (path === "/invalidjwks/jwks") {
        return Response.json({ keys: "not-an-array" });
      }
      return new Response("not found", { status: 404 });
    },
  });
  baseUrl = `http://127.0.0.1:${provider.port}`;
});

afterAll(() => {
  void provider.stop(true);
});

describe("oidc token verifier coverage", () => {
  it("verifies via discovery and maps user claims", async () => {
    const verify = verifierFor("/good/");
    const jwt = await token(
      {
        preferred_username: "",
        email: "a@example.com",
        name: undefined,
        groups: ["nyawit-admins", 7, "qa"],
      },
      { issuer: `${baseUrl}/good/` },
    );
    const user = await verify(jwt);
    expect(user).toMatchObject({
      subject: "user-1",
      username: undefined,
      email: "a@example.com",
      name: undefined,
      groups: ["nyawit-admins", "qa"],
    });
    expect(user.claims).toMatchObject({ sub: "user-1" });
  });

  it("uses an explicit jwksUrl without discovery", async () => {
    const verify = verifierFor("/unused/", {
      OIDC_JWKS_URL: `${baseUrl}/direct-jwks`,
    });
    const jwt = await token({}, { issuer: `${baseUrl}/unused/` });
    expect((await verify(jwt)).subject).toBe("user-1");
  });

  it("reports discovery failures and mismatched issuers", async () => {
    const statusError = await authReason(
      verifierFor("/failstatus/")(await token({}, { issuer: `${baseUrl}/failstatus/` })),
    );
    expect(statusError.reason).toBe("jwks_unavailable");
    expect(statusError.message).toContain("503");

    const noJwks = await authReason(
      verifierFor("/nojwks/")(await token({}, { issuer: `${baseUrl}/nojwks/` })),
    );
    expect(noJwks.reason).toBe("jwks_unavailable");
    expect(noJwks.message).toContain("no jwks_uri");

    const mismatch = await authReason(
      verifierFor("/wrongissuer/")(
        await token({}, { issuer: `${baseUrl}/wrongissuer/` }),
      ),
    );
    expect(mismatch.reason).toBe("invalid_token");
    expect(mismatch.message).toContain("reported issuer");
  });

  it("retries discovery after a failed attempt", async () => {
    const verify = verifierFor("/retry/");
    const jwt = await token({}, { issuer: `${baseUrl}/retry/` });
    const first = await authReason(verify(jwt));
    expect(first.reason).toBe("jwks_unavailable");
    const user = await verify(jwt);
    expect(user.subject).toBe("user-1");
    expect(retryCount).toBe(2);
  });

  it("classifies token errors", async () => {
    const verify = verifierFor("/good/");
    const issuer = `${baseUrl}/good/`;

    const noSubJwt = await token({}, { issuer, subject: null });
    const noSub = await authReason(verify(noSubJwt));
    expect(noSub.reason).toBe("invalid_token");
    expect(noSub.message).toContain("sub");

    const malformed = await authReason(verify("not-a-jwt"));
    expect(malformed.reason).toBe("malformed_token");

    const wrongAudience = await authReason(
      verify(await token({}, { issuer, audience: "other-audience" })),
    );
    expect(wrongAudience.reason).toBe("invalid_token");

    const jwksError = await authReason(
      verifierFor("/invalidjwks/")(
        await token({}, { issuer: `${baseUrl}/invalidjwks/` }),
      ),
    );
    expect(jwksError.reason).toBe("jwks_unavailable");
  });

  it("keeps live view helpers available", () => {
    expect(
      liveViewUrl(
        loadEnv({
          OIDC_ISSUER: `${baseUrl}/good/`,
          OIDC_CLIENT_ID: CLIENT_ID,
          DATABASE_URL: "postgres://nyawit:nyawit@127.0.0.1:5432/nyawit",
        }),
      ),
    ).toBeNull();
  });
});
