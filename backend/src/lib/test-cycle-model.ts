import type { RunStatus } from "./suite-model";
import { expectedStatusForStage } from "./stage";

export const TEST_CYCLE_STAGES = ["red", "green", "refactor"] as const;

export type TestCycleStage = (typeof TEST_CYCLE_STAGES)[number];

export const TEST_CYCLE_STATUSES = [
  "red_expected",
  "green_expected",
  "refactor_expected",
  "complete",
  "stale",
  "abandoned",
] as const;

export type TestCycleStatus = (typeof TEST_CYCLE_STATUSES)[number];

export const TEST_CYCLE_STATUS_LABELS: Record<TestCycleStatus, string> = {
  red_expected: "Red expected",
  green_expected: "Green expected",
  refactor_expected: "Refactor expected",
  complete: "Complete",
  stale: "Stale",
  abandoned: "Abandoned",
};

export const TEST_CYCLE_STAGE_LABELS: Record<TestCycleStage, string> = {
  red: "Red",
  green: "Green",
  refactor: "Refactor",
};

export const TEST_CYCLE_TERMINAL_STATUSES: readonly TestCycleStatus[] = [
  "complete",
  "abandoned",
];

export const TEST_CYCLE_VERDICTS = [
  "pending",
  "met",
  "unmet",
  "stale",
  "abandoned",
] as const;

export type TestCycleVerdict = (typeof TEST_CYCLE_VERDICTS)[number];

export const TEST_CYCLE_VERDICT_LABELS: Record<TestCycleVerdict, string> = {
  pending: "In progress",
  met: "Cycle complete",
  unmet: "Red did not fail",
  stale: "Stale",
  abandoned: "Abandoned",
};

export type TestCycleReviewBucket =
  | "write_red"
  | "implement_green"
  | "refactor"
  | "sign_off"
  | "stale";

export type TestCycleRunSummary = {
  id: string;
  status: RunStatus;
  specVersion: number | null;
};

export type TestCycleCheck = {
  id: string;
  label: string;
  ok: boolean;
  detail: string;
};

export type TestCycleDefinitionOfDone = {
  passed: boolean;
  checks: TestCycleCheck[];
};

export type TestCycle = {
  id: string;
  specId: string;
  specName: string | null;
  specPath: string | null;
  suiteKey: string | null;
  specVersion: number | null;
  status: TestCycleStatus;
  verdict: TestCycleVerdict;
  redRunId: string | null;
  greenRunId: string | null;
  refactorRunId: string | null;
  redRun: TestCycleRunSummary | null;
  greenRun: TestCycleRunSummary | null;
  refactorRun: TestCycleRunSummary | null;
  signoffRunId: string | null;
  signedOff: boolean;
  createdBy: string | null;
  metadata: Record<string, unknown>;
  createdAt: string | null;
  completedAt: string | null;
  abandonedAt: string | null;
  definitionOfDone: TestCycleDefinitionOfDone;
};

export const DEFAULT_TEST_CYCLE_STAGE: TestCycleStage = "red";

export function isTestCycleStage(value: string): value is TestCycleStage {
  return (TEST_CYCLE_STAGES as readonly string[]).includes(value);
}

export function isTestCycleStatus(value: string): value is TestCycleStatus {
  return (TEST_CYCLE_STATUSES as readonly string[]).includes(value);
}

export function normaliseTestCycleStatus(value: unknown): TestCycleStatus {
  return typeof value === "string" && isTestCycleStatus(value)
    ? value
    : "red_expected";
}

export function stageForCycleStatus(
  status: TestCycleStatus,
): TestCycleStage | null {
  switch (status) {
    case "red_expected":
    case "stale":
      return "red";
    case "green_expected":
      return "green";
    case "refactor_expected":
      return "refactor";
    default:
      return null;
  }
}

export function canRunStage(
  status: TestCycleStatus,
  stage: TestCycleStage,
): boolean {
  return stageForCycleStatus(status) === stage;
}

export function expectedStatusForCycleStage(stage: TestCycleStage): RunStatus {
  return expectedStatusForStage(stage);
}

export function signoffRunIdForCycle(input: {
  greenRunId: string | null;
  greenRun: TestCycleRunSummary | null;
  refactorRunId: string | null;
  refactorRun: TestCycleRunSummary | null;
}): string | null {
  if (input.refactorRunId && input.refactorRun?.status === "passed") {
    return input.refactorRunId;
  }
  if (input.greenRunId && input.greenRun?.status === "passed") {
    return input.greenRunId;
  }
  return null;
}

export function nextTestCycleStatus(input: {
  stage: TestCycleStage;
  runStatus: RunStatus;
  requireRefactor: boolean;
}): { status: TestCycleStatus; complete: boolean } {
  if (input.stage === "red") {
    return {
      status: input.runStatus === "failed" ? "green_expected" : "red_expected",
      complete: false,
    };
  }

  if (input.stage === "green") {
    if (input.runStatus !== "passed") {
      return { status: "green_expected", complete: false };
    }
    return input.requireRefactor
      ? { status: "refactor_expected", complete: false }
      : { status: "complete", complete: true };
  }

  if (input.runStatus !== "passed") {
    return { status: "refactor_expected", complete: false };
  }
  return { status: "complete", complete: true };
}

export function testCycleVerdict(input: {
  status: TestCycleStatus;
  redRun: TestCycleRunSummary | null;
}): TestCycleVerdict {
  if (input.status === "abandoned") {
    return "abandoned";
  }
  if (input.status === "stale") {
    return "stale";
  }
  if (input.status === "complete") {
    return "met";
  }
  if (input.status === "red_expected" && input.redRun?.status === "passed") {
    return "unmet";
  }
  return "pending";
}

export function buildDefinitionOfDone(input: {
  status: TestCycleStatus;
  specVersion: number | null;
  redRun: TestCycleRunSummary | null;
  greenRun: TestCycleRunSummary | null;
  refactorRun: TestCycleRunSummary | null;
  requireRefactor: boolean;
}): TestCycleDefinitionOfDone {
  const checks: TestCycleCheck[] = [];

  const redFailed =
    input.redRun !== null && input.redRun.status === "failed";
  checks.push({
    id: "red",
    label: "A failing test was recorded first",
    ok: redFailed,
    detail: input.redRun
      ? `Red run ended as ${input.redRun.status}.`
      : "No red run has been recorded.",
  });

  const greenPassed =
    input.greenRun !== null && input.greenRun.status === "passed";
  checks.push({
    id: "green",
    label: "The test passes on the same spec version",
    ok: greenPassed,
    detail: input.greenRun
      ? `Green run ended as ${input.greenRun.status}.`
      : "No green run has been recorded.",
  });

  const sameVersion =
    input.redRun?.specVersion != null &&
    input.greenRun?.specVersion != null &&
    input.redRun.specVersion === input.greenRun.specVersion &&
    (input.specVersion == null ||
      input.greenRun.specVersion === input.specVersion);
  checks.push({
    id: "version",
    label: "Red and green ran the same spec version",
    ok: sameVersion && greenPassed,
    detail:
      input.redRun?.specVersion != null && input.greenRun?.specVersion != null
        ? `Red ${input.redRun.specVersion}, green ${input.greenRun.specVersion}.`
        : "Both a red and a green run are required.",
  });

  const refactorOk =
    !input.requireRefactor ||
    (input.refactorRun !== null && input.refactorRun.status === "passed");
  checks.push({
    id: "refactor",
    label: input.requireRefactor
      ? "The refactor run still passes"
      : "Refactor is optional",
    ok: refactorOk,
    detail: input.requireRefactor
      ? input.refactorRun
        ? `Refactor run ended as ${input.refactorRun.status}.`
        : "No refactor run has been recorded."
      : "A refactor run is not required for this cycle.",
  });

  const complete = input.status === "complete";
  checks.push({
    id: "complete",
    label: "The cycle is closed",
    ok: complete,
    detail: complete
      ? "The cycle is complete."
      : `Cycle status is ${input.status}.`,
  });

  return { passed: checks.every((check) => check.ok), checks };
}

export function nextCycleAction(cycle: {
  status: TestCycleStatus;
  verdict: TestCycleVerdict;
}): string {
  if (cycle.status === "abandoned") {
    return "Cycle abandoned. Start a new test cycle when ready.";
  }
  if (cycle.verdict === "unmet") {
    return "The red run passed, so it did not prove a missing behaviour. Adjust the test or start a new cycle.";
  }
  switch (cycle.status) {
    case "red_expected":
      return "Write the failing test, then run stage `red`.";
    case "green_expected":
      return "Implement the behaviour, then run stage `green`.";
    case "refactor_expected":
      return "Refactor with the test still green, then run stage `refactor`.";
    case "stale":
      return "The spec changed after red. Restart with a fresh red run.";
    case "complete":
      return "Cycle complete. A human can sign off the final passing run.";
    default:
      return "Start a test cycle to begin.";
  }
}

export function reviewBucketForCycle(
  cycle: Pick<TestCycle, "status" | "verdict" | "redRun" | "signedOff">,
): TestCycleReviewBucket | null {
  if (cycle.status === "stale") {
    return "stale";
  }
  if (cycle.status === "green_expected") {
    return "implement_green";
  }
  if (cycle.status === "refactor_expected") {
    return "refactor";
  }
  if (cycle.status === "complete" && !cycle.signedOff) {
    return "sign_off";
  }
  if (cycle.status === "red_expected") {
    return "write_red";
  }
  return null;
}

export function summariseTestCycles(cycles: readonly TestCycle[]): {
  total: number;
  complete: number;
  pending: number;
  stale: number;
  awaitingSignoff: number;
} {
  let complete = 0;
  let pending = 0;
  let stale = 0;
  let awaitingSignoff = 0;

  for (const cycle of cycles) {
    if (cycle.status === "complete") {
      complete += 1;
      if (!cycle.signedOff) {
        awaitingSignoff += 1;
      }
    } else if (cycle.status === "stale") {
      stale += 1;
    } else if (cycle.status !== "abandoned") {
      pending += 1;
    }
  }

  return { total: cycles.length, complete, pending, stale, awaitingSignoff };
}
