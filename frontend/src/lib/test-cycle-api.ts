import { queryString, requestJson, type ApiResult } from "./api-client";
import type { TestCycle, TestCycleStage } from "./test-cycle";
import type { Run } from "./backend";

const RUN_TIMEOUT_MS = 330_000;

export async function fetchTestCycles(
  accessToken: string,
  options: { spec?: string; status?: string; limit?: number } = {},
): Promise<ApiResult<TestCycle[]>> {
  const query = queryString({
    spec: options.spec,
    status: options.status,
    limit: options.limit,
  });
  const result = await requestJson<{ cycles: TestCycle[] }>(
    accessToken,
    `/api/test-cycles${query}`,
  );
  return result.ok ? { ok: true, data: result.data.cycles } : result;
}

export function fetchTestCycle(
  accessToken: string,
  cycleId: string,
): Promise<ApiResult<TestCycle>> {
  return requestJson<TestCycle>(
    accessToken,
    `/api/test-cycles/${encodeURIComponent(cycleId)}`,
  );
}

export type TestCycleStatusView = {
  specId: string;
  current: TestCycle | null;
  latest: TestCycle | null;
  next: string;
};

export function fetchTestCycleStatus(
  accessToken: string,
  specId: string,
): Promise<ApiResult<TestCycleStatusView>> {
  return requestJson<TestCycleStatusView>(
    accessToken,
    `/api/specs/${encodeURIComponent(specId)}/test-cycle`,
  );
}

export function startTestCycle(
  accessToken: string,
  specId: string,
  metadata?: Record<string, unknown>,
): Promise<ApiResult<{ cycle: TestCycle; created: boolean }>> {
  return requestJson<{ cycle: TestCycle; created: boolean }>(
    accessToken,
    `/api/specs/${encodeURIComponent(specId)}/test-cycles`,
    { method: "POST", body: metadata ? { metadata } : {} },
  );
}

export function runTestCycleStage(
  accessToken: string,
  cycleId: string,
  input: {
    stage: TestCycleStage;
    env?: Record<string, string>;
    environment?: string | null;
    baseUrl?: string | null;
  },
): Promise<ApiResult<{ cycle: TestCycle; run: Run }>> {
  return requestJson<{ cycle: TestCycle; run: Run }>(
    accessToken,
    `/api/test-cycles/${encodeURIComponent(cycleId)}/run`,
    {
      method: "POST",
      body: {
        stage: input.stage,
        env: input.env ?? {},
        environment: input.environment ?? null,
        baseUrl: input.baseUrl ?? null,
      },
      timeoutMs: RUN_TIMEOUT_MS,
    },
  );
}

export function abandonTestCycle(
  accessToken: string,
  cycleId: string,
): Promise<ApiResult<TestCycle>> {
  return requestJson<TestCycle>(
    accessToken,
    `/api/test-cycles/${encodeURIComponent(cycleId)}/abandon`,
    { method: "POST", body: {} },
  );
}
