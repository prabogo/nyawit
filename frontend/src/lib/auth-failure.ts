export const AUTHENTICATION_FAILURE_REASONS = [
  "missing_token",
  "malformed_token",
  "invalid_token",
  "token_expired",
  "unknown_signing_key",
  "jwks_unavailable",
] as const;

export type AuthenticationFailureReason =
  (typeof AUTHENTICATION_FAILURE_REASONS)[number];

export type BackendProblem = {
  detail?: string;
  reason?: string;
};

export function isAuthenticationFailure(
  status?: number,
  reason?: string,
): boolean {
  if (status === 401) {
    return true;
  }

  return Boolean(
    reason &&
      (AUTHENTICATION_FAILURE_REASONS as readonly string[]).includes(reason),
  );
}

export async function readBackendProblem(
  response: Response,
): Promise<BackendProblem> {
  try {
    const body = (await response.json()) as Record<string, unknown>;
    return {
      detail: typeof body.detail === "string" ? body.detail : undefined,
      reason: typeof body.reason === "string" ? body.reason : undefined,
    };
  } catch {
    return {};
  }
}