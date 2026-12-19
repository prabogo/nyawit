import {
  API_TOKEN_PREFIX,
  type ApiTokenStoreApi,
} from "./api-token-store";
import { AuthError, type AuthenticatedUser, type VerifyToken } from "../types";

export function actorOf(user: AuthenticatedUser): string {
  if (user.authMethod === "api_token") {
    const tokenName = user.claims.token_name;
    return typeof tokenName === "string"
      ? `${user.subject} via api-token:${tokenName}`
      : `${user.subject} via api-token`;
  }
  return user.subject;
}

export function createCredentialVerifier(
  verifyToken: VerifyToken,
  apiTokens: Pick<ApiTokenStoreApi, "verifyToken">,
): VerifyToken {
  return async (secret: string): Promise<AuthenticatedUser> => {
    if (!secret.startsWith(API_TOKEN_PREFIX)) {
      return verifyToken(secret);
    }

    const record = await apiTokens.verifyToken(secret);
    if (!record) {
      throw new AuthError("invalid_token", "API token is invalid or revoked");
    }

    return {
      subject: record.ownerSubject,
      username: record.ownerUsername ?? record.name,
      name: record.name,
      groups: [],
      claims: {
        auth_method: "api_token",
        token_id: record.id,
        token_name: record.name,
      },
      authMethod: "api_token",
      portalMember: true,
    };
  };
}
