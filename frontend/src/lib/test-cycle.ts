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

export const TEST_CYCLE_STATUS_TONE: Record<TestCycleStatus, string> = {
  red_expected: "bg-error-100 text-error-800 dark:bg-error-900/30 dark:text-error-200",
  green_expected: "bg-success-100 text-success-800 dark:bg-success-900/30 dark:text-success-200",
  refactor_expected: "bg-info-100 text-info-800 dark:bg-info-900/30 dark:text-info-200",
  complete: "bg-success-100 text-success-800 dark:bg-success-900/30 dark:text-success-200",
  stale: "bg-warning-100 text-warning-800 dark:bg-warning-900/30 dark:text-warning-200",
  abandoned: "bg-neutral-200 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300",
};

export type TestCycleStage = "red" | "green" | "refactor";

export const TEST_CYCLE_STAGE_LABELS: Record<TestCycleStage, string> = {
  red: "Red",
  green: "Green",
  refactor: "Refactor",
};

export type TestCycleRunStatus =
  | "queued"
  | "running"
  | "passed"
  | "failed"
  | "errored"
  | "unavailable"
  | "cancelled";

export type TestCycleRunSummary = {
  id: string;
  status: TestCycleRunStatus;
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

export type TestCycleVerdict = "pending" | "met" | "unmet" | "stale" | "abandoned";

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

export type TestCycleReviewBucket =
  | "write_red"
  | "implement_green"
  | "refactor"
  | "sign_off"
  | "stale";

export const REVIEW_BUCKETS: readonly TestCycleReviewBucket[] = [
  "sign_off",
  "stale",
  "implement_green",
  "refactor",
  "write_red",
];

export const REVIEW_BUCKET_LABELS: Record<TestCycleReviewBucket, string> = {
  write_red: "Record a red run",
  implement_green: "Ready to implement",
  refactor: "Ready to refactor",
  stale: "Stale cycles",
  sign_off: "Ready to sign-off",
};

export function testCycleStatusLabel(status: TestCycleStatus): string {
  return TEST_CYCLE_STATUS_LABELS[status] ?? status;
}

export function testCycleStatusTone(status: TestCycleStatus): string {
  return TEST_CYCLE_STATUS_TONE[status] ?? TEST_CYCLE_STATUS_TONE.abandoned;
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

export function reviewBucketForCycle(
  cycle: Pick<TestCycle, "status" | "redRun" | "signedOff">,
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

export function groupCyclesForReview(
  cycles: readonly TestCycle[],
): { bucket: TestCycleReviewBucket; cycles: TestCycle[] }[] {
  return REVIEW_BUCKETS.map((bucket) => ({
    bucket,
    cycles: cycles.filter((cycle) => reviewBucketForCycle(cycle) === bucket),
  })).filter((group) => group.cycles.length > 0);
}

export function cycleProgress(cycle: Pick<
  TestCycle,
  "redRun" | "greenRun" | "refactorRun" | "status"
>): { completed: number; total: number; percent: number } {
  const total = 3;
  let completed = 0;
  if (cycle.redRun !== null) {
    completed += 1;
  }
  if (cycle.greenRun !== null) {
    completed += 1;
  }
  if (cycle.refactorRun !== null || cycle.status === "complete") {
    completed += 1;
  }
  return {
    completed,
    total,
    percent: Math.round((completed / total) * 100),
  };
}

export function nextCycleAction(cycle: Pick<TestCycle, "status" | "verdict">): string {
  if (cycle.status === "abandoned") {
    return "Cycle abandoned. Start a new test cycle when ready.";
  }
  if (cycle.verdict === "unmet") {
    return "The red run passed, so it did not prove a missing behaviour. Adjust the test or start a new cycle.";
  }
  switch (cycle.status) {
    case "red_expected":
      return "Write the failing test, then run stage red.";
    case "green_expected":
      return "Implement the behaviour, then run stage green.";
    case "refactor_expected":
      return "Refactor with the test still green, then run stage refactor.";
    case "stale":
      return "The spec changed after red. Restart with a fresh red run.";
    case "complete":
      return "Cycle complete. A human can sign-off the final passing run.";
    default:
      return "Start a test cycle to begin.";
  }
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
