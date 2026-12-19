import type { RunStatus } from "./suite-model";

export const STAGES = ["red", "green", "refactor"] as const;

export type Stage = (typeof STAGES)[number];

export const DEFAULT_STAGE: Stage = "green";

export const STAGE_LABELS: Record<Stage, string> = {
  red: "Red",
  green: "Green",
  refactor: "Refactor",
};

export const STAGE_EXPECTED_STATUS: Record<Stage, RunStatus> = {
  red: "failed",
  green: "passed",
  refactor: "passed",
};

export const STAGE_DESCRIPTIONS: Record<Stage, string> = {
  red: "The test is expected to fail.",
  green: "The test is expected to pass; the business flow may still be incomplete.",
  refactor: "The test is expected to pass and the business flow matches the plan.",
};

export type Expectation = "met" | "unmet" | "not_applicable";

export const EXPECTATION_LABELS: Record<Expectation, string> = {
  met: "Expectation met",
  unmet: "Expectation not met",
  not_applicable: "No verdict yet",
};

export function isStage(value: string): value is Stage {
  return (STAGES as readonly string[]).includes(value);
}

export function normaliseStage(value: unknown): Stage {
  return typeof value === "string" && isStage(value)
    ? value
    : DEFAULT_STAGE;
}

export function expectedStatusForStage(stage: Stage): RunStatus {
  return STAGE_EXPECTED_STATUS[stage];
}

export function expectationForStage(
  stage: Stage,
  status: RunStatus,
): Expectation {
  if (
    status === "queued" ||
    status === "running" ||
    status === "unavailable" ||
    status === "cancelled"
  ) {
    return "not_applicable";
  }

  return status === expectedStatusForStage(stage) ? "met" : "unmet";
}

export function runMeetsStage(stage: Stage, status: RunStatus): boolean {
  return expectationForStage(stage, status) === "met";
}