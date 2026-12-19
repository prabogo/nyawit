import {
  mapResult,
  queryString,
  READ_TIMEOUT_MS,
  requestBackendResponse,
  requestJson,
  type ApiResult,
  type ApiMethod,
} from "./api-client";
import type { Expectation, Stage } from "./stage";
import type { Environment } from "./environment";

export type BackendHealth = {
  status: string;
  service: string;
  version: string;
  uptimeSeconds: number;
  timestamp: string;
};

export async function mutateBackend<T>(
  accessToken: string,
  path: string,
  method: ApiMethod,
  body?: unknown,
): Promise<ApiResult<T>> {
  return mutateBackendWithTimeout(accessToken, path, method, body, READ_TIMEOUT_MS);
}

export async function mutateBackendWithTimeout<T>(
  accessToken: string,
  path: string,
  method: ApiMethod,
  body: unknown,
  timeoutMs: number,
): Promise<ApiResult<T>> {
  return requestJson<T>(accessToken, path, { method, body, timeoutMs });
}

export const RUN_STATUSES = [
  "queued",
  "running",
  "passed",
  "failed",
  "errored",
  "unavailable",
  "cancelled",
] as const;

export type RunStatus = (typeof RUN_STATUSES)[number];

export const RUN_TEST_STATES = ["passed", "failed", "pending", "skipped"] as const;

export type RunTestState = (typeof RUN_TEST_STATES)[number];

export type CatalogOption = { value: string; label: string };

export type Catalog = {
  statuses: CatalogOption[];
  browsers: CatalogOption[];
  stages?: CatalogOption[];
};

export type RunnerStatus = {
  runnerConfigured: boolean;
  runnerKind: "http" | "local" | "none";
  liveViewUrl: string | null;
};

export type Suite = {
  id: string;
  key: string;
  name: string;
  baseUrl: string | null;
  baseUrlByEnvironment?: Record<string, string>;
  env: Record<string, string>;
  envByEnvironment?: Record<string, Record<string, string>>;
  browser: string | null;
  specPattern: string;
  description: string | null;
  metadata: Record<string, unknown>;
  specCount: number;
  createdAt: string | null;
  updatedAt: string | null;
};

export type SpecRef = {
  id: string;
  suiteId: string;
  suiteKey: string;
  path: string;
  name: string;
  description: string | null;
  stage?: Stage;
  sizeBytes: number;
  checksum: string;
  lastStatus: RunStatus | null;
  lastRunAt: string | null;
  quarantined?: boolean;
  quarantineReason?: string | null;
  quarantinedBy?: string | null;
  quarantinedAt?: string | null;
  flakeScore?: number | null;
  flakeSampleSize?: number;
  flakePassed?: number;
  flakeFailed?: number;
  flakeWindow?: number;
  flaky?: boolean;
  createdAt: string | null;
  updatedAt: string | null;
};

export type SpecVersion = {
  id: string;
  version: number;
  checksum: string;
  sizeBytes: number;
  createdBy: string | null;
  createdAt: string | null;
};

export type Spec = SpecRef & {
  content: string;
  env: Record<string, string>;
  envByEnvironment?: Record<string, Record<string, string>>;
  metadata: Record<string, unknown>;
  versions: SpecVersion[];
  createdBy: string | null;
  updatedBy: string | null;
};

export type Asset = {
  id: string;
  name: string;
  fileName: string;
  contentType: string;
  byteSize: number;
  sha256: string;
  createdBy: string | null;
  createdAt: string | null;
};

export type HttpHeaders = Record<string, string>;

export type HttpCall = {
  method: string;
  url: string;
  status: number | null;
  durationMs: number | null;
  requestHeaders?: HttpHeaders | null;
  responseHeaders?: HttpHeaders | null;
  requestBody?: string | null;
  responseBody?: string | null;
  error?: string | null;
};

export type RunConsoleKind = "console" | "pageerror";

export type RunConsoleMessage = {
  kind: RunConsoleKind;
  level: string;
  text: string;
  location: string | null;
  stack: string | null;
  at: string | null;
};

export type RunScreenshotPhase = "before" | "step" | "after" | "failure";

export type RunScreenshot = {
  id: string;
  phase: RunScreenshotPhase;
  command: string | null;
  title: string | null;
  titlePath: string[] | null;
  ordinal: number;
  contentType: string;
  width: number | null;
  height: number | null;
  byteSize: number;
  sha256?: string | null;
  capturedAt: string | null;
};

export type RunTrace = {
  id: string;
  title: string | null;
  titlePath: string[] | null;
  ordinal: number;
  fileName: string;
  contentType: string;
  byteSize: number;
  sha256?: string | null;
  capturedAt: string | null;
};

export type RunTest = {
  id: string;
  ordinal: number;
  title: string;
  fullTitle: string | null;
  state: RunTestState;
  durationMs: number | null;
  errorMessage: string | null;
  errorStack: string | null;
  requests: HttpCall[];
  console?: RunConsoleMessage[];
  screenshots: RunScreenshot[];
  traces?: RunTrace[];
};

export type RunRef = {
  id: string;
  specId: string | null;
  specName: string | null;
  specPath: string | null;
  suiteId: string | null;
  suiteKey: string | null;
  status: RunStatus;
  stage?: Stage;
  environment?: string;
  expectation?: Expectation;
  browser: string | null;
  totalTests: number;
  passedTests: number;
  failedTests: number;
  pendingTests: number;
  durationMs: number | null;
  failedTestName: string | null;
  triggeredBy: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  createdAt: string | null;
  specVersion?: number | null;
  cycleId?: string | null;
  playwrightVersion?: string | null;
  evidenceDigest?: string | null;
  evidenceSignature?: string | null;
  evidenceKeyId?: string | null;
  evidenceFrozenAt?: string | null;
};

export type Run = RunRef & {
  baseUrl: string | null;
  env: Record<string, string>;
  exitCode: number | null;
  error: string | null;
  output: string | null;
  metadata: Record<string, unknown>;
  screenshots: RunScreenshot[];
  traces?: RunTrace[];
  tests: RunTest[];
};

export type RunSummary = {
  total: number;
  passed: number;
  failed: number;
  errored: number;
  running: number;
  unavailable: number;
  cancelled: number;
  latestStatus: RunStatus | null;
};

export const SIGNOFF_DECISIONS = ["approved", "rejected", "needs_work"] as const;

export type SignoffDecision = (typeof SIGNOFF_DECISIONS)[number];

export type PolicyCheck = {
  id: string;
  label: string;
  ok: boolean;
  detail: string;
};

export type Signoff = {
  id: string;
  targetType: "run" | "flow_run" | "contract";
  targetId: string;
  decision: SignoffDecision;
  reviewerSub: string | null;
  reviewerName: string | null;
  reviewerEmail: string | null;
  comment: string | null;
  evidenceDigest: string;
  policyResult: { passed: boolean; checks: PolicyCheck[] };
  signature: string | null;
  keyId: string | null;
  supersedesId: string | null;
  createdAt: string;
  suiteId?: string | null;
  suiteKey?: string | null;
  suiteName?: string | null;
  specId?: string | null;
  specName?: string | null;
  verified?: boolean;
};

export type RunEvidence = {
  runId: string;
  digest: string;
  evidenceDigest: string | null;
  signed: boolean;
  verified: boolean;
  keyId: string | null;
  algorithm: string;
  frozenAt: string | null;
  redacted: boolean;
  manifest: Record<string, unknown>;
};

const RUN_TIMEOUT_MS = 330_000;

const RECORD_START_TIMEOUT_MS = 16 * 60_000;

export function fetchCatalog(accessToken: string): Promise<ApiResult<Catalog>> {
  return requestJson<Catalog>(accessToken, "/api/catalog");
}

export type EnvironmentsResponse = {
  environments: Environment[];
  defaultEnvironment: string | null;
};

export function fetchEnvironments(
  accessToken: string,
): Promise<ApiResult<EnvironmentsResponse>> {
  return requestJson<EnvironmentsResponse>(accessToken, "/api/environments");
}

export function createEnvironment(
  accessToken: string,
  input: {
    key: string;
    name: string;
    description?: string | null;
    isDefault?: boolean;
  },
): Promise<ApiResult<Environment>> {
  return mutateBackend<Environment>(accessToken, "/api/environments", "POST", input);
}

export function updateEnvironment(
  accessToken: string,
  environmentId: string,
  input: {
    key?: string;
    name?: string;
    description?: string | null;
    isDefault?: boolean;
  },
): Promise<ApiResult<Environment>> {
  return mutateBackend<Environment>(
    accessToken,
    `/api/environments/${encodeURIComponent(environmentId)}`,
    "PATCH",
    input,
  );
}

export function deleteEnvironment(
  accessToken: string,
  environmentId: string,
): Promise<ApiResult<{ ok: true }>> {
  return mutateBackend<{ ok: true }>(
    accessToken,
    `/api/environments/${encodeURIComponent(environmentId)}`,
    "DELETE",
  );
}

export function fetchRunnerStatus(accessToken: string): Promise<ApiResult<RunnerStatus>> {
  return requestJson<RunnerStatus>(accessToken, "/api/runner/status");
}

export async function fetchSuites(
  accessToken: string,
  options: { search?: string } = {},
): Promise<ApiResult<Suite[]>> {
  const query = queryString({ search: options.search });
  const result = await requestJson<{ suites: Suite[] }>(accessToken, `/api/suites${query}`);
  return mapResult(result, (body) => body.suites);
}

export function fetchSuite(
  accessToken: string,
  suiteId: string,
): Promise<ApiResult<{ suite: Suite; specs: SpecRef[] }>> {
  return requestJson<{ suite: Suite; specs: SpecRef[] }>(
    accessToken,
    `/api/suites/${encodeURIComponent(suiteId)}`,
  );
}

export async function fetchSpecs(
  accessToken: string,
  options: {
    suite?: string;
    search?: string;
    status?: string;
    flakeWindow?: number;
    quarantined?: boolean;
  } = {},
): Promise<ApiResult<SpecRef[]>> {
  const query = queryString({
    suite: options.suite,
    search: options.search,
    status: options.status,
    window: options.flakeWindow,
    quarantined: options.quarantined,
  });
  const result = await requestJson<{ specs: SpecRef[] }>(accessToken, `/api/specs${query}`);
  return mapResult(result, (body) => body.specs);
}

export type SpecFlake = {
  specId: string;
  score: number | null;
  flaky: boolean;
  window: number;
  sampleSize: number;
  passed: number;
  failed: number;
  runs: RunRef[];
};

export function fetchSpecFlake(
  accessToken: string,
  specId: string,
  options: { window?: number } = {},
): Promise<ApiResult<SpecFlake>> {
  const query = queryString({ window: options.window });
  return requestJson<SpecFlake>(
    accessToken,
    `/api/specs/${encodeURIComponent(specId)}/flake${query}`,
  );
}

export function setSpecQuarantine(
  accessToken: string,
  specId: string,
  input: { quarantined: boolean; reason?: string | null },
): Promise<ApiResult<Spec>> {
  return mutateBackend<Spec>(
    accessToken,
    `/api/specs/${encodeURIComponent(specId)}/quarantine`,
    "PATCH",
    input,
  );
}

export function fetchSpec(accessToken: string, specId: string): Promise<ApiResult<Spec>> {
  return requestJson<Spec>(accessToken, `/api/specs/${encodeURIComponent(specId)}`);
}

export function fetchSpecVersion(
  accessToken: string,
  specId: string,
  version: number,
): Promise<ApiResult<SpecVersion & { content: string }>> {
  return requestJson<SpecVersion & { content: string }>(
    accessToken,
    `/api/specs/${encodeURIComponent(specId)}/versions/${version}`,
  );
}

export async function fetchAssets(
  accessToken: string,
  options: { search?: string } = {},
): Promise<ApiResult<Asset[]>> {
  const query = queryString({ search: options.search });
  const result = await requestJson<{ assets: Asset[] }>(accessToken, `/api/assets${query}`);
  return mapResult(result, (body) => body.assets);
}

export function uploadAsset(
  accessToken: string,
  input: {
    name?: string;
    fileName: string;
    contentType?: string;
    dataBase64: string;
  },
): Promise<ApiResult<Asset>> {
  return mutateBackend<Asset>(accessToken, "/api/assets", "POST", input);
}

export function deleteAsset(
  accessToken: string,
  assetId: string,
): Promise<ApiResult<undefined>> {
  return mutateBackend<undefined>(
    accessToken,
    `/api/assets/${encodeURIComponent(assetId)}`,
    "DELETE",
  );
}

export function assetContentUrl(assetId: string): string {
  return `/dashboard/assets/${encodeURIComponent(assetId)}/content`;
}

export function fetchAssetContent(
  accessToken: string,
  assetId: string,
): Promise<Response | null> {
  return requestBackendResponse(
    accessToken,
    `/api/assets/${encodeURIComponent(assetId)}/content`,
  );
}

export type RecordedStep = {
  action: string;
  strategy: string;
  target: string;
  value: string;
  present: boolean;
  assetId?: string | null;
  endStrategy?: string;
  endTarget?: string;
  delaySeconds?: number;
};

export type RecordingStatus = {
  steps: RecordedStep[];
  pendingFileChooser: boolean;
  done: boolean;
};

export type RecordingSession = {
  id: string;
  viewerUrl: string | null;
  suiteId: string;
  startedAt: string;
};

export function startRecording(
  accessToken: string,
  input: { suiteId: string; url: string; browser?: string | null },
): Promise<ApiResult<RecordingSession>> {
  return mutateBackendWithTimeout<RecordingSession>(
    accessToken,
    "/api/recordings",
    "POST",
    input,
    RECORD_START_TIMEOUT_MS,
  );
}

export function fetchRecording(
  accessToken: string,
  sessionId: string,
  since = 0,
): Promise<ApiResult<RecordingStatus>> {
  return requestJson<RecordingStatus>(
    accessToken,
    `/api/recordings/${encodeURIComponent(sessionId)}?since=${Math.max(0, since)}`,
  );
}

export function stopRecording(
  accessToken: string,
  sessionId: string,
): Promise<ApiResult<RecordingStatus>> {
  return mutateBackend<RecordingStatus>(
    accessToken,
    `/api/recordings/${encodeURIComponent(sessionId)}/stop`,
    "POST",
    {},
  );
}

export function attachRecordingFile(
  accessToken: string,
  sessionId: string,
  assetId: string,
): Promise<ApiResult<{ ok: true }>> {
  return mutateBackend<{ ok: true }>(
    accessToken,
    `/api/recordings/${encodeURIComponent(sessionId)}/file`,
    "POST",
    { assetId },
  );
}

export function saveRecording(
  accessToken: string,
  sessionId: string,
  input: {
    name: string;
    description?: string | null;
    steps?: RecordedStep[];
  },
): Promise<ApiResult<{ id: string }>> {
  return mutateBackend<{ id: string }>(
    accessToken,
    `/api/recordings/${encodeURIComponent(sessionId)}/save`,
    "POST",
    input,
  );
}

export async function fetchRuns(
  accessToken: string,
  options: { spec?: string; suite?: string; status?: string; limit?: number } = {},
): Promise<
  | { ok: true; data: RunRef[]; summary: RunSummary }
  | { ok: false; error: string; status?: number }
> {
  const query = queryString({
    spec: options.spec,
    suite: options.suite,
    status: options.status,
    limit: options.limit,
  });
  const result = await requestJson<{ runs: RunRef[]; summary: RunSummary }>(
    accessToken,
    `/api/runs${query}`,
  );
  return result.ok
    ? { ok: true, data: result.data.runs, summary: result.data.summary }
    : result;
}

export function fetchRun(accessToken: string, runId: string): Promise<ApiResult<Run>> {
  return requestJson<Run>(accessToken, `/api/runs/${encodeURIComponent(runId)}`);
}

export function fetchRunEvidence(
  accessToken: string,
  runId: string,
): Promise<ApiResult<RunEvidence>> {
  return requestJson<RunEvidence>(
    accessToken,
    `/api/runs/${encodeURIComponent(runId)}/evidence`,
  );
}

export function runEvidenceBundleUrl(runId: string): string {
  return `/dashboard/runs/${encodeURIComponent(runId)}/evidence/bundle`;
}

export function fetchRunEvidenceBundle(
  accessToken: string,
  runId: string,
): Promise<Response | null> {
  return requestBackendResponse(
    accessToken,
    `/api/runs/${encodeURIComponent(runId)}/evidence/bundle`,
    30_000,
  );
}

export async function fetchSignoffs(
  accessToken: string,
  options: { target?: string; targetType?: string; targetId?: string; decision?: string; limit?: number } = {},
): Promise<ApiResult<Signoff[]>> {
  const query = queryString({
    target: options.target,
    targetType: options.targetType,
    targetId: options.targetId,
    decision: options.decision,
    limit: options.limit,
  });
  const result = await requestJson<{ signoffs: Signoff[] }>(
    accessToken,
    `/api/signoffs${query}`,
  );
  return mapResult(result, (body) => body.signoffs);
}

export function fetchSignoff(
  accessToken: string,
  signoffId: string,
): Promise<ApiResult<Signoff>> {
  return requestJson<Signoff>(
    accessToken,
    `/api/signoffs/${encodeURIComponent(signoffId)}`,
  );
}

export function createSignoff(
  accessToken: string,
  runId: string,
  payload: { decision: SignoffDecision; comment?: string; override?: boolean },
): Promise<ApiResult<Signoff>> {
  return mutateBackend<Signoff>(
    accessToken,
    `/api/runs/${encodeURIComponent(runId)}/signoff`,
    "POST",
    payload,
  );
}

export function supersedeSignoff(
  accessToken: string,
  signoffId: string,
  payload: { decision: SignoffDecision; comment?: string; override?: boolean },
): Promise<ApiResult<Signoff>> {
  return mutateBackend<Signoff>(
    accessToken,
    `/api/signoffs/${encodeURIComponent(signoffId)}/supersede`,
    "POST",
    payload,
  );
}

export async function runSpec(
  accessToken: string,
  specId: string,
  options: {
    env?: Record<string, string>;
    environment?: string | null;
    browser?: string | null;
    baseUrl?: string | null;
  } = {},
): Promise<ApiResult<Run>> {
  return mutateBackendWithTimeout<Run>(
    accessToken,
    `/api/specs/${encodeURIComponent(specId)}/run`,
    "POST",
    {
      env: options.env ?? {},
      environment: options.environment ?? null,
      browser: options.browser ?? null,
      baseUrl: options.baseUrl ?? null,
    },
    RUN_TIMEOUT_MS,
  );
}

export function cancelSpecRun(
  accessToken: string,
  specId: string,
): Promise<ApiResult<{ ok: true; cancelled: boolean }>> {
  return mutateBackend<{ ok: true; cancelled: boolean }>(
    accessToken,
    `/api/specs/${encodeURIComponent(specId)}/cancel`,
    "POST",
    {},
  );
}

export function runScreenshotUrl(runId: string, screenshotId: string): string {
  return `/dashboard/runs/${encodeURIComponent(runId)}/screenshots/${encodeURIComponent(screenshotId)}`;
}

export function fetchRunScreenshot(
  accessToken: string,
  runId: string,
  screenshotId: string,
): Promise<Response | null> {
  return requestBackendResponse(
    accessToken,
    `/api/runs/${encodeURIComponent(runId)}/screenshots/${encodeURIComponent(screenshotId)}`,
  );
}

export function runTraceUrl(runId: string, traceId: string): string {
  return `/dashboard/runs/${encodeURIComponent(runId)}/traces/${encodeURIComponent(traceId)}`;
}

export function runTraceViewerUrl(runId: string, traceId: string): string {
  return `/dashboard/runs/${encodeURIComponent(runId)}/traces/${encodeURIComponent(traceId)}/viewer`;
}

export function fetchRunTrace(
  accessToken: string,
  runId: string,
  traceId: string,
): Promise<Response | null> {
  return requestBackendResponse(
    accessToken,
    `/api/runs/${encodeURIComponent(runId)}/traces/${encodeURIComponent(traceId)}`,
  );
}
