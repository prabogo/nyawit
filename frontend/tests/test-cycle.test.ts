import { describe, expect, it } from "bun:test";

import {
  cycleProgress,
  groupCyclesForReview,
  nextCycleAction,
  reviewBucketForCycle,
  stageForCycleStatus,
  summariseTestCycles,
  type TestCycle,
} from "../src/lib/test-cycle";

function cycle(overrides: Partial<TestCycle> = {}): TestCycle {
  return {
    id: "cycle_1",
    specId: "spec_1",
    specName: "Reserve stock",
    specPath: "e2e/ReserveStock.spec.ts",
    suiteKey: "demo",
    specVersion: 1,
    status: "red_expected",
    verdict: "pending",
    redRunId: null,
    greenRunId: null,
    refactorRunId: null,
    redRun: null,
    greenRun: null,
    refactorRun: null,
    signoffRunId: null,
    signedOff: false,
    createdBy: null,
    metadata: {},
    createdAt: "2026-01-01T00:00:00.000Z",
    completedAt: null,
    abandonedAt: null,
    definitionOfDone: { passed: false, checks: [] },
    ...overrides,
  };
}

describe("test cycle review helpers", () => {
  it("maps a status onto the next stage", () => {
    expect(stageForCycleStatus("red_expected")).toBe("red");
    expect(stageForCycleStatus("green_expected")).toBe("green");
    expect(stageForCycleStatus("refactor_expected")).toBe("refactor");
    expect(stageForCycleStatus("stale")).toBe("red");
    expect(stageForCycleStatus("complete")).toBeNull();
  });

  it("puts a fresh cycle in the write-red bucket", () => {
    expect(reviewBucketForCycle(cycle())).toBe("write_red");
  });

  it("keeps an unmet red run in the write-red bucket", () => {
    expect(
      reviewBucketForCycle(
        cycle({
          status: "red_expected",
          verdict: "unmet",
          redRun: { id: "r1", status: "passed", specVersion: 1 },
        }),
      ),
    ).toBe("write_red");
  });

  it("routes an in-progress cycle to implementation", () => {
    expect(
      reviewBucketForCycle(cycle({ status: "green_expected" })),
    ).toBe("implement_green");
  });

  it("routes a complete, unsigned cycle to sign-off", () => {
    expect(
      reviewBucketForCycle(
        cycle({ status: "complete", signedOff: false }),
      ),
    ).toBe("sign_off");
  });

  it("drops a complete, signed cycle from the queue", () => {
    expect(
      reviewBucketForCycle(cycle({ status: "complete", signedOff: true })),
    ).toBeNull();
  });

  it("groups cycles in a fixed review order and skips empty buckets", () => {
    const groups = groupCyclesForReview([
      cycle({ id: "a", status: "green_expected" }),
      cycle({ id: "b", status: "stale" }),
      cycle({ id: "c", status: "stale" }),
    ]);

    expect(groups.map((group) => group.bucket)).toEqual([
      "stale",
      "implement_green",
    ]);
    expect(groups[0]?.cycles.map((entry) => entry.id)).toEqual(["b", "c"]);
  });

  it("counts captured stages as progress", () => {
    const progress = cycleProgress({
      status: "green_expected",
      redRun: { id: "r1", status: "failed", specVersion: 1 },
      greenRun: null,
      refactorRun: null,
    });
    expect(progress).toEqual({ completed: 1, total: 3, percent: 33 });
  });

  it("explains the next action for each status", () => {
    expect(nextCycleAction({ status: "red_expected", verdict: "pending" })).toContain(
      "stage red",
    );
    expect(
      nextCycleAction({ status: "red_expected", verdict: "unmet" }),
    ).toContain("red run passed");
    expect(nextCycleAction({ status: "complete", verdict: "met" })).toContain(
      "sign-off",
    );
  });

  it("summarises a mixed queue", () => {
    const summary = summariseTestCycles([
      cycle({ id: "1", status: "complete", signedOff: false }),
      cycle({ id: "2", status: "green_expected" }),
      cycle({ id: "3", status: "stale" }),
      cycle({ id: "4", status: "abandoned" }),
    ]);

    expect(summary).toEqual({
      total: 4,
      complete: 1,
      pending: 1,
      stale: 1,
      awaitingSignoff: 1,
    });
  });
});
