import { redirectToLogoutIfAuthenticationFailed } from "@/server/auth-redirect";

import { readBackendProblem } from "./auth-failure";
import { internalBackendUrl } from "./env";

export type ApiResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: string; status?: number };

export type ApiMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export const READ_TIMEOUT_MS = 8_000;

export function backendUrl(path: string): string {
  return `${internalBackendUrl.replace(/\/$/, "")}${path}`;
}

export async function handleBackendFailure(
  response: Response,
): Promise<{ status: number; error: string }> {
  const problem = await readBackendProblem(response);
  redirectToLogoutIfAuthenticationFailed(response.status, problem.reason);

  return {
    status: response.status,
    error: problem.detail ?? `Backend responded with ${response.status}`,
  };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Unknown error";
}

export async function requestJson<T>(
  accessToken: string,
  path: string,
  options: { method?: ApiMethod; body?: unknown; timeoutMs?: number } = {},
): Promise<ApiResult<T>> {
  const { method = "GET", body, timeoutMs = READ_TIMEOUT_MS } = options;

  let response: Response;
  try {
    response = await fetch(backendUrl(path), {
      method,
      cache: "no-store",
      headers: {
        authorization: `Bearer ${accessToken}`,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    return { ok: false, error: errorMessage(error) };
  }

  if (!response.ok) {
    return { ok: false, ...(await handleBackendFailure(response)) };
  }

  if (response.status === 204) {
    return { ok: true, data: undefined as T };
  }

  try {
    return { ok: true, data: (await response.json()) as T };
  } catch (error) {
    return { ok: false, error: errorMessage(error) };
  }
}

export async function requestBackendResponse(
  accessToken: string,
  path: string,
  timeoutMs = READ_TIMEOUT_MS,
): Promise<Response | null> {
  let response: Response;
  try {
    response = await fetch(backendUrl(path), {
      cache: "no-store",
      headers: { authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    return null;
  }

  if (!response.ok) {
    await handleBackendFailure(response);
    return null;
  }

  return response;
}

export function mapResult<T, U>(
  result: ApiResult<T>,
  map: (data: T) => U,
): ApiResult<U> {
  return result.ok ? { ok: true, data: map(result.data) } : result;
}

export function queryString(
  values: Record<string, string | number | boolean | null | undefined>,
): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined || value === null || value === "") {
      continue;
    }
    params.set(key, String(value));
  }
  const query = params.toString();
  return query ? `?${query}` : "";
}
