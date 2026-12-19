import type {
  E2eFlowCatalog,
  E2eFlowRef,
  E2eFlowRunProgress,
  E2eFlowRunRef,
  E2eFlowRunStatus,
  E2eFlowRunSummary,
  E2eFlowStepKind,
  E2eFlowStepRunStatus,
} from "./flow-api";
import { labelFor, parseEnvBlock } from "./format";
import { parseEnvByEnvironment } from "./suite";
import { DEFAULT_STAGE, normaliseStage, type Stage } from "./stage";

export {
  formatDuration as formatFlowDuration,
  formatElapsedClock,
  formatEnvBlock,
  parseEnvBlock,
} from "./format";


export const DEFAULT_FLOW_STEP_DELAY_SECONDS = 1;

export const DEFAULT_FLOW_DELAY_SECONDS = DEFAULT_FLOW_STEP_DELAY_SECONDS;

export type E2eFlowCatalogOptions = E2eFlowCatalog;

export const FALLBACK_E2E_FLOW_CATALOG: E2eFlowCatalogOptions = {
  stepKinds: [{ value: "spec", label: "Spec" }],
  statuses: [
    { value: "passed", label: "Passed" },
    { value: "failed", label: "Failed" },
    { value: "errored", label: "Errored" },
    { value: "unavailable", label: "Not executable" },
    { value: "cancelled", label: "Cancelled" },
  ],
  stepStatuses: [
    { value: "passed", label: "Passed" },
    { value: "failed", label: "Failed" },
    { value: "errored", label: "Errored" },
    { value: "unavailable", label: "Not executable" },
    { value: "cancelled", label: "Cancelled" },
    { value: "skipped", label: "Skipped" },
  ],
};

export function flowStatusLabel(
  status: string | null,
  catalog: E2eFlowCatalogOptions = FALLBACK_E2E_FLOW_CATALOG,
): string {
  return labelFor(catalog.statuses, status) ?? "Unknown";
}

export function flowStepStatusLabel(
  status: string | null,
  catalog: E2eFlowCatalogOptions = FALLBACK_E2E_FLOW_CATALOG,
): string {
  return labelFor(catalog.stepStatuses, status) ?? "Unknown";
}

export function flowStepKindLabel(
  kind: string | null,
  catalog: E2eFlowCatalogOptions = FALLBACK_E2E_FLOW_CATALOG,
): string {
  return labelFor(catalog.stepKinds, kind) ?? "Step";
}

export type FlowTone = "neutral" | "progress" | "ok" | "bad" | "warn" | "muted";

export function flowStatusTone(status: string): FlowTone {
  switch (status) {
    case "passed":
      return "ok";
    case "failed":
      return "bad";
    case "errored":
      return "warn";
    case "unavailable":
    case "cancelled":
      return "muted";
    default:
      return "neutral";
  }
}

export function flowStepStatusTone(status: string): FlowTone {
  switch (status) {
    case "passed":
      return "ok";
    case "failed":
      return "bad";
    case "errored":
      return "warn";
    case "unavailable":
    case "cancelled":
    case "skipped":
      return "muted";
    default:
      return "neutral";
  }
}

export type FlowBadgeVariant = "default" | "success" | "warning" | "error" | "info";

export function flowStatusVariant(tone: FlowTone): FlowBadgeVariant {
  switch (tone) {
    case "ok":
      return "success";
    case "bad":
      return "error";
    case "warn":
      return "warning";
    case "progress":
      return "info";
    default:
      return "default";
  }
}

export function describeFlowSummary(summary: E2eFlowRunSummary): string {
  if (summary.total === 0) {
    return "No run yet";
  }

  const parts = [`${summary.total} run${summary.total === 1 ? "" : "s"}`];
  if (summary.passed > 0) parts.push(`${summary.passed} passed`);
  if (summary.failed > 0) parts.push(`${summary.failed} failed`);
  if (summary.errored > 0) parts.push(`${summary.errored} errored`);
  if (summary.unavailable > 0) parts.push(`${summary.unavailable} not executable`);
  if (summary.cancelled > 0) parts.push(`${summary.cancelled} cancelled`);

  return parts.join(" · ");
}

export function describeStepProgress(
  run: Pick<E2eFlowRunRef, "totalSteps" | "passedSteps" | "skippedSteps" | "status">,
): string {
  if (run.totalSteps === 0) {
    return "no steps";
  }

  const parts = [`${run.passedSteps} of ${run.totalSteps} step${run.totalSteps === 1 ? "" : "s"} passed`];
  if (run.skippedSteps > 0) {
    parts.push(`${run.skippedSteps} skipped`);
  }

  return parts.join(" · ");
}

export function describeFlowFailure(run: E2eFlowRunRef): string | null {
  if (run.status === "passed") {
    return null;
  }
  if (run.error) {
    return run.error;
  }
  if (run.status === "cancelled") {
    return "The flow was stopped before it finished.";
  }
  if (run.failedStepName) {
    return `Step "${run.failedStepName}" did not pass.`;
  }
  return "The flow did not produce a verdict.";
}

export function describeFlowRunProgress(elapsedMs: number): string {
  if (elapsedMs < 2_000) {
    return "Starting the flow…";
  }
  if (elapsedMs < 15_000) {
    return "Running the steps in order…";
  }
  if (elapsedMs < 60_000) {
    return "Still running — a spec step can take up to a minute.";
  }
  return "Still running — the report opens when the last step finishes.";
}

export function describeFlowStepProgress(
  progress: E2eFlowRunProgress | null,
): string | null {
  if (!progress || progress.status === "idle") {
    return null;
  }

  if (progress.currentStep) {
    return `Step ${progress.currentStep.ordinal + 1} of ${progress.totalSteps}: ${progress.currentStep.name}`;
  }

  if (progress.status === "finished" || progress.completedSteps >= progress.totalSteps) {
    return progress.totalSteps === 0
      ? "This flow had no steps to run."
      : `All ${progress.totalSteps} step${progress.totalSteps === 1 ? "" : "s"} finished.`;
  }

  return `${progress.completedSteps} of ${progress.totalSteps} steps done.`;
}

export function flowRunReadiness(input: {
  flow: Pick<E2eFlowRef, "stepCount" | "key"> | null;
  brokenSteps: number;
  runnerConfigured: boolean;
}): { ready: boolean; reason: string | null } {
  if (!input.flow) {
    return { ready: false, reason: "This flow no longer exists." };
  }
  if (input.flow.stepCount === 0) {
    return {
      ready: false,
      reason: "This flow has no steps. Add one first.",
    };
  }
  if (input.brokenSteps > 0) {
    return {
      ready: false,
      reason: `${input.brokenSteps} step${input.brokenSteps === 1 ? "" : "s"} point at a deleted spec. Edit the flow to re-add ${input.brokenSteps === 1 ? "it" : "them"}.`,
    };
  }
  if (!input.runnerConfigured) {
    return {
      ready: false,
      reason:
        "No runner is configured, so the steps would be recorded as not executable.",
    };
  }

  return { ready: true, reason: null };
}

function text(form: FormData, key: string): string | null {
  const value = form.get(key);
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

export const E2E_FLOW_FORM_FIELDS = {
  key: "key",
  name: "name",
  description: "description",
  stage: "stage",
  env: "env",
  envByEnvironmentPrefix: "envByEnvironment.",
  stepKind: "stepKind",
  stepSuiteId: "stepSuiteId",
  stepSpecId: "stepSpecId",
  stepName: "stepName",
  stepDelaySeconds: "stepDelaySeconds",
} as const;

export type E2eFlowStepFormValues = {
  kind: E2eFlowStepKind;
  specId: string | null;
  nameOverride: string | null;
  delaySeconds: number;
};

export type E2eFlowFormValues = {
  key: string;
  name: string;
  description: string | null;
  stage: Stage;
  env: Record<string, string>;
  envByEnvironment: Record<string, Record<string, string>>;
  steps: E2eFlowStepFormValues[];
};

export function parseE2eFlowForm(form: FormData): E2eFlowFormValues {
  const key = text(form, E2E_FLOW_FORM_FIELDS.key) ?? "";

  const kinds = form.getAll(E2E_FLOW_FORM_FIELDS.stepKind).map(String);
  const specIds = form.getAll(E2E_FLOW_FORM_FIELDS.stepSpecId).map(String);
  const names = form.getAll(E2E_FLOW_FORM_FIELDS.stepName).map(String);
  const delays = form.getAll(E2E_FLOW_FORM_FIELDS.stepDelaySeconds).map(String);

  const steps: E2eFlowStepFormValues[] = [];

  for (const [index] of kinds.entries()) {
    const specId = blankToNull(specIds[index]);

    if (specId === null) {
      continue;
    }

    steps.push({
      kind: "spec",
      specId,
      nameOverride: blankToNull(names[index]),
      delaySeconds: parseDelaySeconds(delays[index] ?? null),
    });
  }

  return {
    key,
    name: text(form, E2E_FLOW_FORM_FIELDS.name) ?? humaniseKey(key),
    description: text(form, E2E_FLOW_FORM_FIELDS.description),
    stage: normaliseStage(
      text(form, E2E_FLOW_FORM_FIELDS.stage) ?? DEFAULT_STAGE,
    ),
    env: parseEnvBlock(text(form, E2E_FLOW_FORM_FIELDS.env)),
    envByEnvironment: parseEnvByEnvironment(
      form,
      E2E_FLOW_FORM_FIELDS.envByEnvironmentPrefix,
    ),
    steps,
  };
}

function parseDelaySeconds(value: string | null): number {
  if (value === null || value.trim() === "") {
    return DEFAULT_FLOW_STEP_DELAY_SECONDS;
  }
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) {
    return DEFAULT_FLOW_STEP_DELAY_SECONDS;
  }
  return Math.trunc(parsed);
}

function blankToNull(value: string | undefined): string | null {
  if (value === undefined) {
    return null;
  }
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

export function humaniseKey(key: string): string {
  const words = key.replace(/[._-]+/g, " ").trim();
  if (words === "") {
    return "Untitled flow";
  }
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function stepLabel(step: {
  nameOverride: string | null;
  specName: string | null;
  ordinal: number;
}): string {
  return step.nameOverride ?? step.specName ?? `Step ${step.ordinal + 1}`;
}

export function flowHealthStatus(flow: { lastStatus: E2eFlowRunStatus | null }): E2eFlowRunStatus | null {
  return flow.lastStatus;
}

export function flowStepCounts(steps: readonly { kind: E2eFlowStepKind | string }[]): {
  specs: number;
} {
  return { specs: steps.length };
}

export type { E2eFlowStepRunStatus };
