import type { BaseUrlByEnvironment, EnvByEnvironment } from "./env-layers";
import type { Expectation, Stage } from "./stage";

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

export const TERMINAL_RUN_STATUSES: readonly RunStatus[] = [
  "passed",
  "failed",
  "errored",
  "unavailable",
  "cancelled",
];

export const RUN_STATUS_LABELS: Record<RunStatus, string> = {
  queued: "Queued",
  running: "Running",
  passed: "Passed",
  failed: "Failed",
  errored: "Errored",
  unavailable: "No runner",
  cancelled: "Cancelled",
};

export const RUN_STATUS_TONES: Record<
  RunStatus,
  "neutral" | "progress" | "ok" | "bad" | "warn" | "muted"
> = {
  queued: "neutral",
  running: "progress",
  passed: "ok",
  failed: "bad",
  errored: "warn",
  unavailable: "muted",
  cancelled: "muted",
};

export const RUN_TEST_STATES = ["passed", "failed", "pending", "skipped"] as const;

export type RunTestState = (typeof RUN_TEST_STATES)[number];

export const RUN_SCREENSHOT_PHASES = ["before", "step", "after", "failure"] as const;

export type RunScreenshotPhase = (typeof RUN_SCREENSHOT_PHASES)[number];

export const RUN_SCREENSHOT_PHASE_LABELS: Record<RunScreenshotPhase, string> = {
  before: "Before",
  step: "Step",
  after: "After",
  failure: "Failure",
};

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

export type CapturedScreenshot = {
  phase: RunScreenshotPhase;
  command: string | null;
  titlePath: string[];
  contentType: string;
  width: number | null;
  height: number | null;
  byteSize: number;
  dataBase64: string;
  capturedAt: string | null;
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

export type CapturedConsoleMessage = RunConsoleMessage & {
  titlePath: string[];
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

export type CapturedTrace = {
  title: string | null;
  titlePath: string[];
  fileName: string;
  contentType: string;
  byteSize: number;
  dataBase64: string;
  capturedAt: string | null;
};

export const BROWSERS = ["chromium", "firefox", "webkit"] as const;

export const DEFAULT_RUNNER_VERSION = "1.66.1";

export function isRunStatus(value: string): value is RunStatus {
  return (RUN_STATUSES as readonly string[]).includes(value);
}

export function isTerminalRun(status: RunStatus): boolean {
  return TERMINAL_RUN_STATUSES.includes(status);
}

function asRunTestState(value: unknown): RunTestState {
  return typeof value === "string" && (RUN_TEST_STATES as readonly string[]).includes(value)
    ? (value as RunTestState)
    : "skipped";
}

export function normaliseSpecPath(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/^\.\//, "")
    .replace(/^\/+/, "")
    .replace(/\\/g, "/")
    .replace(/^(?:cypress|playwright|tests?)\/+/, "")
    .replace(/\/{2,}/g, "/");

  return cleaned;
}

export function isSafeSpecPath(path: string): boolean {
  if (path.length === 0 || path.length > 200) {
    return false;
  }
  if (path.includes("..") || path.startsWith("/") || path.endsWith("/")) {
    return false;
  }
  if (!/^[A-Za-z0-9._/-]+$/.test(path)) {
    return false;
  }
  return /\.spec\.(ts|js|mts|cts)$/.test(path);
}

export function specFileName(path: string): string {
  const parts = path.split("/");
  return parts[parts.length - 1] ?? path;
}

export function defaultSpecName(path: string): string {
  return specFileName(path).replace(/\.spec\.(ts|js|mts|cts)$/, "");
}

export function toPascalCase(value: string): string {
  return value
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[^A-Za-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter((word) => word.length > 0)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join("");
}

export function specPathFromName(value: string): string {
  return `e2e/${toPascalCase(value)}.spec.ts`;
}

export type Suite = {
  id: string;
  key: string;
  name: string;
  baseUrl: string | null;
  baseUrlByEnvironment: BaseUrlByEnvironment;
  env: Record<string, string>;
  envByEnvironment: EnvByEnvironment;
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
  stage: Stage;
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

export type Spec = SpecRef & {
  content: string;
  env: Record<string, string>;
  envByEnvironment: EnvByEnvironment;
  metadata: Record<string, unknown>;
  versions: SpecVersion[];
  createdBy: string | null;
  updatedBy: string | null;
};

export type SpecVersion = {
  id: string;
  version: number;
  checksum: string;
  sizeBytes: number;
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
  stage: Stage;
  environment?: string;
  expectation: Expectation;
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

export type SuiteInput = {
  key: string;
  name: string;
  baseUrl: string | null;
  baseUrlByEnvironment?: BaseUrlByEnvironment;
  env: Record<string, string>;
  envByEnvironment?: EnvByEnvironment;
  browser: string | null;
  specPattern: string;
  description: string | null;
  metadata: Record<string, unknown>;
};

export type SpecInput = {
  suiteId: string;
  path: string;
  name: string;
  description: string | null;
  content: string;
  env: Record<string, string>;
  envByEnvironment?: EnvByEnvironment;
  metadata: Record<string, unknown>;
  stage?: Stage;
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

export function emptyRunSummary(): RunSummary {
  return {
    total: 0,
    passed: 0,
    failed: 0,
    errored: 0,
    running: 0,
    unavailable: 0,
    cancelled: 0,
    latestStatus: null,
  };
}

export function summariseRuns(
  runs: readonly { status: RunStatus }[],
): RunSummary {
  const summary = emptyRunSummary();
  summary.total = runs.length;

  for (const run of runs) {
    if (run.status === "passed") summary.passed += 1;
    else if (run.status === "failed") summary.failed += 1;
    else if (run.status === "errored") summary.errored += 1;
    else if (run.status === "unavailable") summary.unavailable += 1;
    else if (run.status === "cancelled") summary.cancelled += 1;
    else summary.running += 1;
  }

  summary.latestStatus = runs[0]?.status ?? null;
  return summary;
}

export function resolveRunOutcome(input: {
  exitCode: number | null;
  failedTests: number;
  totalTests: number;
  timedOut: boolean;
}): RunStatus {
  if (input.timedOut) {
    return "errored";
  }
  if (input.failedTests > 0) {
    return "failed";
  }
  if (input.exitCode === 0 && input.totalTests > 0) {
    return "passed";
  }
  if (input.exitCode === 0) {
    return "errored";
  }
  return "errored";
}

export { asRunTestState };
