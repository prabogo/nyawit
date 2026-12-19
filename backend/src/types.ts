export type AuthenticatedUser = {
  subject: string;
  username?: string;
  email?: string;
  name?: string;
  groups: string[];
  claims: Record<string, unknown>;
  authMethod?: "oidc" | "api_token" | "local";
  portalMember?: boolean;
};

export type AuthFailureReason =
  | "missing_token"
  | "malformed_token"
  | "invalid_token"
  | "token_expired"
  | "unknown_signing_key"
  | "jwks_unavailable"
  | "not_a_portal_member"

export class AuthError extends Error {
  readonly reason: AuthFailureReason;

  constructor(reason: AuthFailureReason, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "AuthError";
    this.reason = reason;
  }
}

export type VerifyToken = (token: string) => Promise<AuthenticatedUser>;

export type AppBindings = {
  Variables: {
    requestId: string;
    user: AuthenticatedUser;
  };
};
