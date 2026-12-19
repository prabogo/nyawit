import { createRemoteJWKSet, jwtVerify, type JWTPayload } from "jose";

import type { AuthConfig } from "./config";
import { AuthError, type AuthenticatedUser, type VerifyToken } from "./types";


export function createTokenVerifier(config: AuthConfig): VerifyToken {
  let discovery: Promise<{
    keys: ReturnType<typeof createRemoteJWKSet>;
    issuer: string;
  }> | null = null;

  async function resolveJwksUri(): Promise<string> {
    if (config.jwksUrl) {
      return config.jwksUrl;
    }

    const url = new URL(".well-known/openid-configuration", config.issuerUrl);
    const response = await fetch(url, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(5000),
    });

    if (!response.ok) {
      throw new AuthError(
        "jwks_unavailable",
        `OIDC discovery failed: ${url} returned ${response.status}`,
      );
    }

    const body = (await response.json()) as {
      issuer?: string;
      jwks_uri?: string;
    };

    if (!body.jwks_uri) {
      throw new AuthError(
        "jwks_unavailable",
        `OIDC discovery document at ${url} has no jwks_uri`,
      );
    }

    if (body.issuer && !sameIssuer(body.issuer, config.issuer)) {
      throw new AuthError(
        "invalid_token",
        `OIDC discovery reported issuer "${body.issuer}" but "${config.issuer}" is configured`,
      );
    }

    return body.jwks_uri;
  }

  function getKeySet() {
    discovery ??= resolveJwksUri().then((jwksUri) => ({
      keys: createRemoteJWKSet(new URL(jwksUri)),
      issuer: config.issuer,
    }));

    discovery.catch(() => {
      discovery = null;
    });

    return discovery;
  }

  return async function verifyToken(token: string): Promise<AuthenticatedUser> {
    const { keys, issuer } = await getKeySet();

    let payload: JWTPayload;
    try {
      const result = await jwtVerify(token, keys, {
        issuer,
        audience: config.audience,
        clockTolerance: config.clockToleranceSeconds,
      });
      payload = result.payload;
    } catch (error) {
      throw toAuthError(error);
    }

    if (!payload.sub) {
      throw new AuthError("invalid_token", "Token has no `sub` claim");
    }

    return toUser(payload);
  };
}

function sameIssuer(a: string, b: string): boolean {
  const normalise = (value: string) => value.replace(/\/+$/, "");
  return normalise(a) === normalise(b);
}

function toAuthError(error: unknown): AuthError {
  const message = error instanceof Error ? error.message : "Token verification failed";

  const code = (error as { code?: string }).code;
  if (code === "ERR_JWT_EXPIRED") {
    return new AuthError("token_expired", message, { cause: error });
  }
  if (code === "ERR_JWKS_NO_MATCHING_KEY") {
    return new AuthError("unknown_signing_key", message, { cause: error });
  }
  if (code === "ERR_JWKS_MULTIPLE_MATCHING_KEYS" || code?.startsWith("ERR_JWKS")) {
    return new AuthError("jwks_unavailable", message, { cause: error });
  }
  if (code === "ERR_JWS_INVALID" || code === "ERR_JWT_INVALID") {
    return new AuthError("malformed_token", message, { cause: error });
  }
  return new AuthError("invalid_token", message, { cause: error });
}

function toUser(payload: JWTPayload): AuthenticatedUser {
  return {
    subject: String(payload.sub),
    username: asString(payload.preferred_username),
    email: asString(payload.email),
    name: asString(payload.name),
    groups: asStringArray(payload.groups),
    claims: payload,
  };
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter((item): item is string => typeof item === "string");
}
