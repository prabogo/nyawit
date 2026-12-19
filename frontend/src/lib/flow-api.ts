import { queryString, READ_TIMEOUT_MS, requestJson, type ApiResult } from "./api-client";
import type { Expectation, Stage } from "./stage";

export const E2E_FLOW_STEP_KINDS = ["spec"] as const;

export type E2eFlowStepKind = (typeof E2E_FLOW_STEP_KINDS)[number];

export const E2E_FLOW_RUN_STATUSES = [
  "passed",
  "failed",
  "errored",
  "unavailable",
  "cancelled",
] as const;

export type E2eFlowRunStatus = (typeof E2E_FLOW_RUN_STATUSES)[number];

export const E2E_FLOW_STEP_RUN_STATUSES = [
  "passed",
  "failed",
  "errored",
  "unavailable",
  "cancelled",
  "skipped",
] as const;

export type E2eFlowStepRunStatus = (typeof E2E_FLOW_STEP_RUN_STATUSES)[number];

export type E2eCatalogOption = { value: string; label: string };

export type E2eFlowCatalog = {
  stepKinds: E2eCatalogOption[];
  statuses: E2eCatalogOption[];
  stepStatuses: E2eCatalogOption[];
  stages?: E2eCatalogOption[];
};

export type E2eFlowStep = {
  id: string;
  flowId: string;
  ordinal: number;
  kind: E2eFlowStepKind;
  specId: string | null;
  suiteId: string | null;
  specName: string | null;
  target: string | null;
  nameOverride: string | null;
  delaySeconds: number;
  label: string;
  broken: boolean;
  metadata: Record<string, unknown>;
  createdAt: string | null;
};

export type E2eFlowRef = {
  id: string;
  key: string;
  name: string;
  description: string | null;
  stage?: Stage;
  stepCount: number;
  lastStatus: E2eFlowRunStatus | null;
  lastRunAt: string | null;
  createdAt: string | null;
  updatedAt: string | null;
};

export type E2eFlow = E2eFlowRef & {
  env: Record<string, string>;
  envByEnvironment?: Record<string, Record<string, string>>;
  metadata: Record<string, unknown>;
  steps: E2eFlowStep[];
  createdBy: string | null;
  updatedBy: string | null;
};

export type E2eFlowRunStep = {
  id: string;
  ordinal: number;
  kind: E2eFlowStepKind;
  name: string;
  target: string | null;
  delaySeconds: number;
  status: E2eFlowStepRunStatus;
  durationMs: number | null;
  error: string | null;
  suiteRunId: string | null;
};

export type E2eFlowRunRef = {
  id: string;
  flowId: string | null;
  flowKey: string | null;
  flowName: string | null;
  status: E2eFlowRunStatus;
  stage?: Stage;
  environment?: string;
  expectation?: Expectation;
  totalSteps: number;
  passedSteps: number;
  failedSteps: number;
  skippedSteps: number;
  durationMs: number | null;
  failedStepName: string | null;
  error: string | null;
  triggeredBy: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  createdAt: string | null;
};

export type E2eFlowRun = E2eFlowRunRef & {
  env: Record<string, string>;
  metadata: Record<string, unknown>;
  steps: E2eFlowRunStep[];
};

export type E2eFlowRunProgressStatus = "idle" | "running" | "finished";

export type E2eFlowRunProgressStep = {
  ordinal: number;
  name: string;
  target: string | null;
};

export type E2eFlowRunProgress = {
  flowId: string;
  status: E2eFlowRunProgressStatus;
  totalSteps: number;
  completedSteps: number;
  currentStep: E2eFlowRunProgressStep | null;
  percent: number;
  startedAt: string | null;
  updatedAt: string | null;
};

export type E2eFlowRunSummary = {
  total: number;
  passed: number;
  failed: number;
  errored: number;
  unavailable: number;
  cancelled: number;
  latestStatus: E2eFlowRunStatus | null;
};

export type E2eFlowCandidates = {
  suites: { id: string; key: string; name: string; specCount: number }[];
  specs: { id: string; suiteId: string; name: string; target: string }[];
};

const E2E_RUN_TIMEOUT_MS = 900_000;

export function fetchE2eFlowCatalog(
  accessToken: string,
): Promise<ApiResult<E2eFlowCatalog>> {
  return requestJson<E2eFlowCatalog>(accessToken, "/api/e2e-flows/catalog");
}

export async function fetchE2eFlows(
  accessToken: string,
  options: { search?: string } = {},
): Promise<ApiResult<E2eFlowRef[]>> {
  const query = queryString({ search: options.search });
  const result = await requestJson<{ flows: E2eFlowRef[] }>(
    accessToken,
    `/api/e2e-flows${query}`,
  );
  return result.ok ? { ok: true, data: result.data.flows } : result;
}

export function fetchE2eFlow(
  accessToken: string,
  flowId: string,
): Promise<ApiResult<E2eFlow>> {
  return requestJson<E2eFlow>(accessToken, `/api/e2e-flows/${encodeURIComponent(flowId)}`);
}

export function fetchE2eFlowCandidates(
  accessToken: string,
): Promise<ApiResult<E2eFlowCandidates>> {
  return requestJson<E2eFlowCandidates>(accessToken, "/api/e2e-flows/candidates");
}

export async function fetchE2eFlowRuns(
  accessToken: string,
  options: { flow?: string; status?: string; limit?: number } = {},
): Promise<
  | { ok: true; data: E2eFlowRunRef[]; summary: E2eFlowRunSummary }
  | { ok: false; error: string; status?: number }
> {
  const query = queryString({
    flow: options.flow,
    status: options.status,
    limit: options.limit,
  });
  const result = await requestJson<{
    runs: E2eFlowRunRef[];
    summary: E2eFlowRunSummary;
  }>(accessToken, `/api/e2e-flows/runs${query}`);

  return result.ok
    ? { ok: true, data: result.data.runs, summary: result.data.summary }
    : result;
}

export function fetchE2eFlowRun(
  accessToken: string,
  runId: string,
): Promise<ApiResult<E2eFlowRun>> {
  return requestJson<E2eFlowRun>(
    accessToken,
    `/api/e2e-flows/runs/${encodeURIComponent(runId)}`,
  );
}

export function fetchE2eFlowProgress(
  accessToken: string,
  flowId: string,
): Promise<ApiResult<E2eFlowRunProgress>> {
  return requestJson<E2eFlowRunProgress>(
    accessToken,
    `/api/e2e-flows/${encodeURIComponent(flowId)}/progress`,
  );
}

export function runE2eFlow(
  accessToken: string,
  flowId: string,
  options: { env?: Record<string, string>; environment?: string | null } = {},
): Promise<ApiResult<E2eFlowRun>> {
  return requestJson<E2eFlowRun>(
    accessToken,
    `/api/e2e-flows/${encodeURIComponent(flowId)}/run`,
    {
      method: "POST",
      body: { env: options.env ?? {}, environment: options.environment ?? null },
      timeoutMs: E2E_RUN_TIMEOUT_MS,
    },
  );
}

export function cancelE2eFlowRun(
  accessToken: string,
  flowId: string,
): Promise<ApiResult<{ ok: true; cancelled: boolean }>> {
  return requestJson<{ ok: true; cancelled: boolean }>(
    accessToken,
    `/api/e2e-flows/${encodeURIComponent(flowId)}/cancel`,
    { method: "POST", body: {}, timeoutMs: READ_TIMEOUT_MS },
  );
}

export function saveE2eFlow(
  accessToken: string,
  payload: unknown,
  flowId?: string | null,
): Promise<ApiResult<E2eFlow>> {
  return flowId
    ? requestJson<E2eFlow>(
        accessToken,
        `/api/e2e-flows/${encodeURIComponent(flowId)}`,
        { method: "PUT", body: payload },
      )
    : requestJson<E2eFlow>(accessToken, "/api/e2e-flows", { method: "POST", body: payload });
}

export function deleteE2eFlow(
  accessToken: string,
  flowId: string,
): Promise<ApiResult<unknown>> {
  return requestJson(accessToken, `/api/e2e-flows/${encodeURIComponent(flowId)}`, {
    method: "DELETE",
  });
}

export function deleteE2eFlowRun(
  accessToken: string,
  runId: string,
): Promise<ApiResult<unknown>> {
  return requestJson(accessToken, `/api/e2e-flows/runs/${encodeURIComponent(runId)}`, {
    method: "DELETE",
  });
}
