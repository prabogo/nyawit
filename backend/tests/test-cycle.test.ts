import { describe, expect, it } from "bun:test";

import {
  buildDefinitionOfDone,
  canRunStage,
  nextTestCycleStatus,
  reviewBucketForCycle,
  signoffRunIdForCycle,
  stageForCycleStatus,
  summariseTestCycles,
  testCycleVerdict,
  type TestCycle,
  type TestCycleRunSummary,
  type TestCycleStatus,
} from "../src/lib/test-cycle-model";
import {
  runTestCycleStageSchema,
  startTestCycleSchema,
} from "../src/lib/test-cycle-validation";
import {
  TestCycleError,
  createTestCycleService,
} from "../src/lib/test-cycle-service";
import type { TestCycleStoreApi } from "../src/lib/test-cycle-store";
import type { RunService } from "../src/lib/run-service";
import type { SuiteStoreApi } from "../src/lib/suite-store";
import type { Run, RunStatus } from "../src/lib/suite-model";

function runSummary(
  id: string,
  status: RunStatus,
  specVersion: number | null,
): TestCycleRunSummary {
  return { id, status, specVersion };
}

describe("test cycle model", () => {
  it("maps each active status onto the stage it expects", () => {
    expect(stageForCycleStatus("red_expected")).toBe("red");
    expect(stageForCycleStatus("green_expected")).toBe("green");
    expect(stageForCycleStatus("refactor_expected")).toBe("refactor");
    expect(stageForCycleStatus("stale")).toBe("red");
    expect(stageForCycleStatus("complete")).toBeNull();
    expect(stageForCycleStatus("abandoned")).toBeNull();
  });

  it("only allows the stage that comes next", () => {
    expect(canRunStage("red_expected", "red")).toBe(true);
    expect(canRunStage("red_expected", "green")).toBe(false);
    expect(canRunStage("green_expected", "green")).toBe(true);
    expect(canRunStage("green_expected", "red")).toBe(false);
    expect(canRunStage("refactor_expected", "refactor")).toBe(true);
    expect(canRunStage("stale", "red")).toBe(true);
    expect(canRunStage("complete", "green")).toBe(false);
    expect(canRunStage("abandoned", "red")).toBe(false);
  });

  it("advances red only when the test failed first", () => {
    expect(
      nextTestCycleStatus({ stage: "red", runStatus: "failed", requireRefactor: false }),
    ).toEqual({ status: "green_expected", complete: false });

    for (const status of ["passed", "errored", "unavailable", "cancelled"] as RunStatus[]) {
      expect(
        nextTestCycleStatus({ stage: "red", runStatus: status, requireRefactor: false }),
      ).toEqual({ status: "red_expected", complete: false });
    }
  });

  it("completes on green and optionally requires a refactor", () => {
    expect(
      nextTestCycleStatus({ stage: "green", runStatus: "passed", requireRefactor: false }),
    ).toEqual({ status: "complete", complete: true });

    expect(
      nextTestCycleStatus({ stage: "green", runStatus: "passed", requireRefactor: true }),
    ).toEqual({ status: "refactor_expected", complete: false });

    expect(
      nextTestCycleStatus({ stage: "refactor", runStatus: "passed", requireRefactor: true }),
    ).toEqual({ status: "complete", complete: true });

    expect(
      nextTestCycleStatus({ stage: "green", runStatus: "failed", requireRefactor: false }),
    ).toEqual({ status: "green_expected", complete: false });
  });

  it("signs off the last stage run that passed", () => {
    const green = runSummary("g", "passed", 1);
    const refactor = runSummary("f", "passed", 1);

    expect(
      signoffRunIdForCycle({
        greenRunId: "g",
        greenRun: green,
        refactorRunId: null,
        refactorRun: null,
      }),
    ).toBe("g");

    expect(
      signoffRunIdForCycle({
        greenRunId: "g",
        greenRun: green,
        refactorRunId: "f",
        refactorRun: refactor,
      }),
    ).toBe("f");

    expect(
      signoffRunIdForCycle({
        greenRunId: "g",
        greenRun: green,
        refactorRunId: "f",
        refactorRun: runSummary("f", "failed", 1),
      }),
    ).toBe("g");

    expect(
      signoffRunIdForCycle({
        greenRunId: "g",
        greenRun: runSummary("g", "failed", 1),
        refactorRunId: null,
        refactorRun: null,
      }),
    ).toBeNull();
  });

  it("treats a passing red run as unmet, not a pass", () => {
    expect(
      testCycleVerdict({
        status: "red_expected",
        redRun: runSummary("run_1", "passed", 1),
      }),
    ).toBe("unmet");
    expect(
      testCycleVerdict({
        status: "red_expected",
        redRun: runSummary("run_1", "failed", 1),
      }),
    ).toBe("pending");
    expect(
      testCycleVerdict({ status: "complete", redRun: runSummary("run_1", "failed", 1) }),
    ).toBe("met");
    expect(testCycleVerdict({ status: "stale", redRun: null })).toBe("stale");
  });

  it("builds a definition of done that requires a version match", () => {
    const done = buildDefinitionOfDone({
      status: "complete",
      specVersion: 2,
      redRun: runSummary("r", "failed", 2),
      greenRun: runSummary("g", "passed", 2),
      refactorRun: null,
      requireRefactor: false,
    });
    expect(done.passed).toBe(true);

    const stale = buildDefinitionOfDone({
      status: "complete",
      specVersion: 2,
      redRun: runSummary("r", "failed", 1),
      greenRun: runSummary("g", "passed", 2),
      refactorRun: null,
      requireRefactor: false,
    });
    expect(stale.passed).toBe(false);
    expect(stale.checks.find((check) => check.id === "version")?.ok).toBe(false);
  });

  it("routes cycles into a review bucket", () => {
    const base = {
      redRun: null,
      signedOff: false,
      verdict: "pending" as const,
    };
    expect(reviewBucketForCycle({ ...base, status: "red_expected" })).toBe("write_red");
    expect(reviewBucketForCycle({ ...base, status: "green_expected" })).toBe(
      "implement_green",
    );
    expect(reviewBucketForCycle({ ...base, status: "refactor_expected" })).toBe(
      "refactor",
    );
    expect(reviewBucketForCycle({ ...base, status: "stale" })).toBe("stale");
    expect(
      reviewBucketForCycle({
        ...base,
        status: "complete",
        redRun: runSummary("r", "failed", 1),
      }),
    ).toBe("sign_off");
    expect(
      reviewBucketForCycle({
        ...base,
        status: "complete",
        signedOff: true,
        redRun: runSummary("r", "failed", 1),
      }),
    ).toBeNull();
  });

  it("folds cycles into a summary", () => {
    const cycle = (overrides: Partial<TestCycle>): TestCycle =>
      ({
        id: "c",
        specId: "s",
        specName: null,
        specPath: null,
        suiteKey: null,
        specVersion: 1,
        status: "complete",
        verdict: "met",
        redRunId: "r",
        greenRunId: "g",
        refactorRunId: null,
        redRun: runSummary("r", "failed", 1),
        greenRun: runSummary("g", "passed", 1),
        refactorRun: null,
        signoffRunId: "g",
        signedOff: false,
        createdBy: null,
        metadata: {},
        createdAt: null,
        completedAt: null,
        abandonedAt: null,
        definitionOfDone: { passed: true, checks: [] },
        ...overrides,
      });

    const summary = summariseTestCycles([
      cycle({ id: "1" }),
      cycle({ id: "2", status: "green_expected", verdict: "pending" }),
      cycle({ id: "3", status: "stale", verdict: "stale" }),
      cycle({ id: "4", status: "abandoned", verdict: "abandoned" }),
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

describe("test cycle validation", () => {
  it("defaults the start body to empty metadata", () => {
    expect(startTestCycleSchema.parse({})).toEqual({ metadata: {} });
  });

  it("requires a known stage and stringifies env values", () => {
    const parsed = runTestCycleStageSchema.parse({
      stage: "green",
      env: { tenant: 7, enabled: true },
    });
    expect(parsed.env).toEqual({ tenant: "7", enabled: "true" });
    expect(runTestCycleStageSchema.safeParse({ stage: "blue" }).success).toBe(false);
  });
});

function fakeRun(id: string, status: RunStatus, specVersion: number | null): Run {
  return { id, status, specVersion } as unknown as Run;
}

function harness(options: {
  status?: TestCycleStatus;
  specVersion?: number | null;
  targetVersion?: number | null;
  runStatus?: RunStatus;
  requireRefactor?: boolean;
  hasActive?: boolean;
}) {
  const runs = new Map<string, TestCycleRunSummary>();
  const state = {
    id: "cycle_1",
    specId: "spec_1",
    specVersion: options.specVersion ?? 1,
    status: options.status ?? "red_expected",
    redRunId: null as string | null,
    greenRunId: null as string | null,
    refactorRunId: null as string | null,
  };
  let counter = 0;

  const cycle = (): TestCycle => {
    const redRun = state.redRunId ? runs.get(state.redRunId) ?? null : null;
    const greenRun = state.greenRunId ? runs.get(state.greenRunId) ?? null : null;
    const refactorRun = state.refactorRunId
      ? runs.get(state.refactorRunId) ?? null
      : null;
    return {
      id: state.id,
      specId: state.specId,
      specName: "Spec",
      specPath: "e2e/Spec.spec.ts",
      suiteKey: "demo",
      specVersion: state.specVersion,
      status: state.status,
      verdict: testCycleVerdict({ status: state.status, redRun }),
      redRunId: state.redRunId,
      greenRunId: state.greenRunId,
      refactorRunId: state.refactorRunId,
      redRun,
      greenRun,
      refactorRun,
      signoffRunId: signoffRunIdForCycle({
        greenRunId: state.greenRunId,
        greenRun,
        refactorRunId: state.refactorRunId,
        refactorRun,
      }),
      signedOff: false,
      createdBy: "user",
      metadata: {},
      createdAt: "2024-01-01T00:00:00.000Z",
      completedAt: null,
      abandonedAt: null,
      definitionOfDone: buildDefinitionOfDone({
        status: state.status,
        specVersion: state.specVersion,
        redRun,
        greenRun,
        refactorRun,
        requireRefactor: options.requireRefactor ?? false,
      }),
    };
  };

  const store = {
    create: async (input: { specVersion: number | null }) => {
      state.specVersion = input.specVersion ?? state.specVersion;
      return cycle();
    },
    get: async () => cycle(),
    latestForSpec: async () => cycle(),
    currentForSpec: async () => (options.hasActive === false ? null : cycle()),
    list: async () => [cycle()],
    update: async (
      _id: string,
      patch: {
        status?: TestCycleStatus;
        specVersion?: number | null;
        redRunId?: string | null;
        greenRunId?: string | null;
        refactorRunId?: string | null;
        clearGreenRunId?: boolean;
        clearRefactorRunId?: boolean;
      },
    ) => {
      if (patch.status) state.status = patch.status;
      if (patch.specVersion != null) state.specVersion = patch.specVersion;
      if (patch.redRunId) state.redRunId = patch.redRunId;
      if (patch.clearGreenRunId) state.greenRunId = null;
      if (patch.greenRunId) state.greenRunId = patch.greenRunId;
      if (patch.clearRefactorRunId) state.refactorRunId = null;
      if (patch.refactorRunId) state.refactorRunId = patch.refactorRunId;
      return cycle();
    },
    attachRun: async () => {},
  } as unknown as TestCycleStoreApi;

  const specStages: string[] = [];
  const suiteStore = {
    getRunTarget: async () => ({
      specId: state.specId,
      specVersion: options.targetVersion ?? state.specVersion,
    }),
    setSpecStage: async (_specId: string, stage: string) => {
      specStages.push(stage);
      return true;
    },
  } as unknown as SuiteStoreApi;

  const suiteRuns = {
    runnerKind: "http",
    liveViewUrl: null,
    running: () => false,
    cancel: async () => false,
    run: async () => {
      counter += 1;
      const id = `run_${counter}`;
      const status = options.runStatus ?? "failed";
      const version = options.targetVersion ?? state.specVersion;
      const run = fakeRun(id, status, version);
      runs.set(id, runSummary(id, status, version));
      return run;
    },
  } as unknown as RunService;

  const service = createTestCycleService({
    store,
    suiteStore,
    suiteRuns,
    requireRefactor: options.requireRefactor ?? false,
  });

  return { service, state, specStages };
}

describe("test cycle service", () => {
  it("creates a cycle when none is active", async () => {
    const { service } = harness({ hasActive: false });
    const result = await service.start({ specId: "spec_1", createdBy: "user" });
    expect(result.created).toBe(true);
    expect(result.cycle.status).toBe("red_expected");
  });

  it("reuses an active cycle instead of duplicating it", async () => {
    const { service } = harness({ hasActive: true });
    const result = await service.start({ specId: "spec_1", createdBy: "user" });
    expect(result.created).toBe(false);
  });

  it("refuses green before a red run", async () => {
    const { service } = harness({ status: "red_expected" });
    let caught: unknown;
    try {
      await service.runStage({
        cycleId: "cycle_1",
        stage: "green",
        triggeredBy: "user",
      });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(TestCycleError);
  });

  it("advances to green after a failing red run", async () => {
    const { service } = harness({ status: "red_expected", runStatus: "failed" });
    const result = await service.runStage({
      cycleId: "cycle_1",
      stage: "red",
      triggeredBy: "user",
    });
    expect(result.cycle.status).toBe("green_expected");
  });

  it("starts a cycle with the spec in red", async () => {
    const { service, specStages } = harness({ hasActive: false });
    await service.start({ specId: "spec_1", createdBy: "user" });
    expect(specStages).toEqual(["red"]);
  });

  it("moves the spec to green once red fails as expected", async () => {
    const { service, specStages } = harness({
      status: "red_expected",
      runStatus: "failed",
    });
    await service.runStage({
      cycleId: "cycle_1",
      stage: "red",
      triggeredBy: "user",
    });
    expect(specStages).toEqual(["red", "green"]);
  });

  it("keeps the spec in green after green passes", async () => {
    const { service, specStages } = harness({
      status: "green_expected",
      specVersion: 3,
      targetVersion: 3,
      runStatus: "passed",
    });
    await service.runStage({
      cycleId: "cycle_1",
      stage: "green",
      triggeredBy: "user",
    });
    expect(specStages).toEqual(["green", "green"]);
  });

  it("moves the spec to refactor when a refactor run is required", async () => {
    const { service, specStages } = harness({
      status: "green_expected",
      specVersion: 3,
      targetVersion: 3,
      runStatus: "passed",
      requireRefactor: true,
    });
    const result = await service.runStage({
      cycleId: "cycle_1",
      stage: "green",
      triggeredBy: "user",
    });
    expect(result.cycle.status).toBe("refactor_expected");
    expect(specStages).toEqual(["green", "refactor"]);
  });

  it("completes a required refactor cycle only after refactor passes", async () => {
    const { service, specStages } = harness({
      status: "refactor_expected",
      specVersion: 3,
      targetVersion: 3,
      runStatus: "passed",
      requireRefactor: true,
    });
    const result = await service.runStage({
      cycleId: "cycle_1",
      stage: "refactor",
      triggeredBy: "user",
    });
    expect(result.cycle.status).toBe("complete");
    expect(specStages).toEqual(["refactor", "refactor"]);
  });

  it("keeps the cycle red when the red run passes", async () => {
    const { service } = harness({ status: "red_expected", runStatus: "passed" });
    const result = await service.runStage({
      cycleId: "cycle_1",
      stage: "red",
      triggeredBy: "user",
    });
    expect(result.cycle.status).toBe("red_expected");
    expect(result.cycle.verdict).toBe("unmet");
  });

  it("completes a cycle when green passes on the same version", async () => {
    const { service } = harness({
      status: "green_expected",
      specVersion: 3,
      targetVersion: 3,
      runStatus: "passed",
    });
    const result = await service.runStage({
      cycleId: "cycle_1",
      stage: "green",
      triggeredBy: "user",
    });
    expect(result.cycle.status).toBe("complete");
  });

  it("marks the cycle stale when the spec version changes", async () => {
    const { service, state } = harness({
      status: "green_expected",
      specVersion: 1,
      targetVersion: 2,
      runStatus: "passed",
    });
    let caught: unknown;
    try {
      await service.runStage({
        cycleId: "cycle_1",
        stage: "green",
        triggeredBy: "user",
      });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(TestCycleError);
    expect(state.status).toBe("stale");
  });
});
