export const STAGES = ["red", "green", "refactor"] as const;

export type Stage = (typeof STAGES)[number];

export type Expectation = "met" | "unmet" | "not_applicable";

export const DEFAULT_STAGE: Stage = "green";

export const STAGE_LABELS: Record<Stage, string> = {
  red: "Red",
  green: "Green",
  refactor: "Refactor",
};

export const STAGE_DESCRIPTIONS: Record<Stage, string> = {
  red: "The test is expected to fail.",
  green: "The test is expected to pass; the business flow may still be incomplete.",
  refactor: "The test is expected to pass and the business flow matches the plan.",
};

export const STAGE_EXPECTED_STATUS: Record<Stage, "passed" | "failed"> = {
  red: "failed",
  green: "passed",
  refactor: "passed",
};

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

export function stageLabel(value: string | null | undefined): string {
  return STAGE_LABELS[normaliseStage(value)];
}

export function stageDescription(value: string | null | undefined): string {
  return STAGE_DESCRIPTIONS[normaliseStage(value)];
}

export function stageOptions(): { value: Stage; label: string }[] {
  return STAGES.map((stage) => ({
    value: stage,
    label: STAGE_LABELS[stage],
  }));
}

export function expectationForStage(
  stage: string | null | undefined,
  status: string,
): Expectation {
  if (
    status === "queued" ||
    status === "running" ||
    status === "unavailable" ||
    status === "cancelled"
  ) {
    return "not_applicable";
  }

  return status === STAGE_EXPECTED_STATUS[normaliseStage(stage)]
    ? "met"
    : "unmet";
}

export function expectationTone(
  expectation: Expectation,
): "ok" | "bad" | "muted" {
  if (expectation === "met") {
    return "ok";
  }
  if (expectation === "unmet") {
    return "bad";
  }
  return "muted";
}