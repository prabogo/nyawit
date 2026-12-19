import type { EnvByEnvironment } from "./env-layers";
import type { RunStatus } from "./suite-model";
import type { Expectation, Stage } from "./stage";

export const DEFAULT_E2E_FLOW_STEP_DELAY_SECONDS = 1;

export const DEFAULT_E2E_FLOW_DELAY_SECONDS = DEFAULT_E2E_FLOW_STEP_DELAY_SECONDS;

export const MAX_E2E_FLOW_DELAY_SECONDS = 600;

export const E2E_FLOW_STEP_KINDS = ["spec"] as const;

export type E2eFlowStepKind = (typeof E2E_FLOW_STEP_KINDS)[number];

export const E2E_FLOW_STEP_KIND_LABELS: Record<E2eFlowStepKind, string> = {
  spec: "Spec",
};

export const E2E_FLOW_RUN_STATUSES = [
  "passed",
  "failed",
  "errored",
  "unavailable",
  "cancelled",
] as const;

export type E2eFlowRunStatus = (typeof E2E_FLOW_RUN_STATUSES)[number];

export const E2E_FLOW_RUN_STATUS_LABELS: Record<E2eFlowRunStatus, string> = {
  passed: "Passed",
  failed: "Failed",
  errored: "Errored",
  unavailable: "Not executable",
  cancelled: "Cancelled",
};

export const E2E_FLOW_RUN_STATUS_TONES: Record<
  E2eFlowRunStatus,
  "neutral" | "progress" | "ok" | "bad" | "warn" | "muted"
> = {
  passed: "ok",
  failed: "bad",
  errored: "warn",
  unavailable: "muted",
  cancelled: "muted",
};

export const E2E_FLOW_STEP_RUN_STATUSES = [
  "passed",
  "failed",
  "errored",
  "unavailable",
  "cancelled",
  "skipped",
] as const;

export type E2eFlowStepRunStatus = (typeof E2E_FLOW_STEP_RUN_STATUSES)[number];

export const E2E_FLOW_STEP_RUN_STATUS_LABELS: Record<E2eFlowStepRunStatus, string> = {
  passed: "Passed",
  failed: "Failed",
  errored: "Errored",
  unavailable: "Not executable",
  cancelled: "Cancelled",
  skipped: "Skipped",
};

export const E2E_FLOW_STEP_RUN_STATUS_TONES: Record<
  E2eFlowStepRunStatus,
  "neutral" | "progress" | "ok" | "bad" | "warn" | "muted"
> = {
  passed: "ok",
  failed: "bad",
  errored: "warn",
  unavailable: "muted",
  cancelled: "muted",
  skipped: "neutral",
};

export function isE2eFlowStepKind(value: string): value is E2eFlowStepKind {
  return (E2E_FLOW_STEP_KINDS as readonly string[]).includes(value);
}

export function isE2eFlowRunStatus(value: string): value is E2eFlowRunStatus {
  return (E2E_FLOW_RUN_STATUSES as readonly string[]).includes(value);
}

export function isE2eFlowStepRunStatus(
  value: string,
): value is E2eFlowStepRunStatus {
  return (E2E_FLOW_STEP_RUN_STATUSES as readonly string[]).includes(value);
}

export function normaliseFlowKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function defaultFlowName(key: string): string {
  const words = normaliseFlowKey(key).replace(/[._-]+/g, " ").trim();
  if (words === "") {
    return "Untitled flow";
  }
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function orderSteps<T extends { ordinal?: number }>(
  steps: readonly T[],
): (T & { ordinal: number })[] {
  return steps.map((step, index) => ({ ...step, ordinal: index }));
}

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
  stage: Stage;
  stepCount: number;
  lastStatus: E2eFlowRunStatus | null;
  lastRunAt: string | null;
  createdAt: string | null;
  updatedAt: string | null;
};

export type E2eFlow = E2eFlowRef & {
  env: Record<string, string>;
  envByEnvironment?: EnvByEnvironment;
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
  stage: Stage;
  environment?: string;
  expectation: Expectation;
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

export function emptyE2eFlowRunProgress(flowId: string): E2eFlowRunProgress {
  return {
    flowId,
    status: "idle",
    totalSteps: 0,
    completedSteps: 0,
    currentStep: null,
    percent: 0,
    startedAt: null,
    updatedAt: null,
  };
}

export function flowProgressPercent(
  completedSteps: number,
  totalSteps: number,
): number {
  if (!Number.isFinite(totalSteps) || totalSteps <= 0) {
    return 0;
  }
  const ratio = Math.min(1, Math.max(0, completedSteps / totalSteps));
  return Math.round(ratio * 100);
}

export type E2eFlowRunSummary = {
  total: number;
  passed: number;
  failed: number;
  errored: number;
  unavailable: number;
  cancelled: number;
  latestStatus: E2eFlowRunStatus | null;
};

export function emptyE2eFlowRunSummary(): E2eFlowRunSummary {
  return {
    total: 0,
    passed: 0,
    failed: 0,
    errored: 0,
    unavailable: 0,
    cancelled: 0,
    latestStatus: null,
  };
}

export function summariseE2eFlowRuns(
  runs: readonly { status: E2eFlowRunStatus }[],
): E2eFlowRunSummary {
  const summary = emptyE2eFlowRunSummary();
  summary.total = runs.length;

  for (const run of runs) {
    if (run.status === "passed") summary.passed += 1;
    else if (run.status === "failed") summary.failed += 1;
    else if (run.status === "errored") summary.errored += 1;
    else if (run.status === "cancelled") summary.cancelled += 1;
    else summary.unavailable += 1;
  }

  summary.latestStatus = runs[0]?.status ?? null;
  return summary;
}

export type E2eFlowStepInput = {
  kind: E2eFlowStepKind;
  specId: string | null;
  nameOverride: string | null;
  delaySeconds: number;
  metadata: Record<string, unknown>;
};

export type E2eFlowInput = {
  key: string;
  name: string;
  description: string | null;
  env: Record<string, string>;
  envByEnvironment?: EnvByEnvironment;
  metadata: Record<string, unknown>;
  stage?: Stage;
  steps: E2eFlowStepInput[];
};

export function stepStatusFromRun(status: RunStatus): E2eFlowStepRunStatus {
  switch (status) {
    case "passed":
      return "passed";
    case "failed":
      return "failed";
    case "unavailable":
      return "unavailable";
    case "cancelled":
      return "cancelled";
    case "queued":
    case "running":
      return "errored";
    case "errored":
    default:
      return "errored";
  }
}

export function resolveFlowOutcome(
  steps: readonly { status: E2eFlowStepRunStatus }[],
): E2eFlowRunStatus {
  if (steps.length === 0) {
    return "errored";
  }

  const first = steps.find((step) => step.status !== "passed" && step.status !== "skipped");
  if (!first) {
    return steps.every((step) => step.status === "passed") ? "passed" : "errored";
  }

  switch (first.status) {
    case "failed":
      return "failed";
    case "unavailable":
      return "unavailable";
    case "cancelled":
      return "cancelled";
    default:
      return "errored";
  }
}

export function describeFlowFailure(input: {
  ordinal: number;
  name: string;
  kind: E2eFlowStepKind;
  status: E2eFlowStepRunStatus;
  error: string | null;
}): string {
  const surface = E2E_FLOW_STEP_KIND_LABELS[input.kind];
  const position = `${input.ordinal + 1}. ${input.name} (${surface})`;

  if (input.status === "unavailable") {
    return `${position} could not execute: ${input.error ?? "its target is not configured"}`;
  }
  if (input.status === "cancelled") {
    return `${position} was stopped before it finished.`;
  }
  if (input.status === "errored") {
    return `${position} errored: ${input.error ?? "it produced no readable result"}`;
  }
  return `${position} failed: ${input.error ?? "it did not pass"}`;
}

export function describeSkippedStep(cause: { ordinal: number; name: string }): string {
  return `Not run: step ${cause.ordinal + 1} (${cause.name}) stopped the flow.`;
}

export function describeCancelledFlowStep(): string {
  return "Not run: the flow was stopped before this step.";
}
