import { requestJson, type ApiResult } from "./api-client";
import type { ApiTokenSummary } from "./mcp";

export type McpResult<T> = ApiResult<T>;

export async function fetchApiTokens(
  accessToken: string,
): Promise<McpResult<ApiTokenSummary[]>> {
  const result = await requestJson<{ tokens?: ApiTokenSummary[] }>(
    accessToken,
    "/api/tokens",
  );
  return result.ok
    ? { ok: true, data: result.data.tokens ?? [] }
    : result;
}
