import { timingSafeEqual } from "node:crypto";

import { AuthError, type AuthenticatedUser, type VerifyToken } from "../types";

export function createLocalVerifier(options: {
  token: string;
  username: string;
}): VerifyToken {
  const expected = Buffer.from(options.token, "utf8");

  return async function verifyLocalToken(secret: string): Promise<AuthenticatedUser> {
    const supplied = Buffer.from(secret, "utf8");
    const matches =
      supplied.length === expected.length && timingSafeEqual(supplied, expected);

    if (!matches) {
      throw new AuthError("invalid_token", "Local auth token is invalid");
    }

    return {
      subject: "local",
      username: options.username,
      name: options.username,
      groups: [],
      claims: { auth_method: "local", local: true },
      authMethod: "local",
      portalMember: true,
    };
  };
}
