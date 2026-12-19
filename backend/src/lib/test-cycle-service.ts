import type { Run } from "./suite-model";
import type { RunService } from "./run-service";
import type { SuiteStoreApi } from "./suite-store";
import type { DynamicValueResolver } from "./dynamic-values";
import {
  canRunStage,
  nextTestCycleStatus,
  stageForCycleStatus,
  testCycleVerdict,
  nextCycleAction,
  type TestCycle,
  type TestCycleStage,
  type TestCycleStatus,
} from "./test-cycle-model";
import type { ContractGateResult } from "./contract-gate";
import type {
  TestCycleFilters,
  TestCyclePatch,
  TestCycleStoreApi,
} from "./test-cycle-store";

export class TestCycleError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "TestCycleError";
  }
}

export type StartTestCycleInput = {
  specId: string;
  createdBy: string | null;
  metadata?: Record<string, unknown>;
};

export type RunTestCycleStageInput = {
  cycleId: string;
  stage: TestCycleStage;
  env?: Record<string, string>;
  environment?: string | null;
  baseUrl?: string | null;
  triggeredBy: string | null;
  resolver?: DynamicValueResolver;
};

export type TestCycleStatusView = {
  current: TestCycle | null;
  latest: TestCycle | null;
  next: string;
};

export type TestCycleService = {
  start(input: StartTestCycleInput): Promise<{ cycle: TestCycle; created: boolean }>;
  runStage(input: RunTestCycleStageInput): Promise<{ cycle: TestCycle; run: Run; contract?: ContractGateResult | null }>;
  get(id: string): Promise<TestCycle | null>;
  currentForSpec(specId: string): Promise<TestCycle | null>;
  list(filters?: TestCycleFilters): Promise<TestCycle[]>;
  abandon(id: string): Promise<TestCycle>;
  statusForSpec(specId: string): Promise<TestCycleStatusView>;
};

export type TestCycleServiceOptions = {
  store: TestCycleStoreApi;
  suiteStore: SuiteStoreApi;
  suiteRuns: RunService;
  requireRefactor?: boolean;
  contractGate?: (specId: string, run: Run) => Promise<ContractGateResult | null>;
};

function sameVersion(anchor: number | null, current: number | null): boolean {
  if (anchor == null || current == null) {
    return true;
  }
  return anchor === current;
}

function stageForNextStatus(
  status: TestCycleStatus,
  lastStage: TestCycleStage,
): TestCycleStage {
  switch (status) {
    case "red_expected":
    case "stale":
      return "red";
    case "green_expected":
      return "green";
    case "refactor_expected":
      return "refactor";
    case "complete":
      return lastStage === "refactor" ? "refactor" : "green";
    default:
      return lastStage;
  }
}

export function createTestCycleService(
  options: TestCycleServiceOptions,
): TestCycleService {
  const { store, suiteStore, suiteRuns } = options;
  const requireRefactor = options.requireRefactor ?? false;

  function nextAfterRun(
    stage: TestCycleStage,
    run: Run,
  ): TestCyclePatch {
    const next = nextTestCycleStatus({
      stage,
      runStatus: run.status,
      requireRefactor,
    });

    const patch: TestCyclePatch = { status: next.status };

    if (stage === "red") {
      patch.redRunId = run.id;
      patch.specVersion = run.specVersion ?? null;
      patch.clearGreenRunId = true;
      patch.clearRefactorRunId = true;
    } else if (stage === "green") {
      patch.greenRunId = run.id;
    } else {
      patch.refactorRunId = run.id;
    }

    if (next.complete) {
      patch.completedAt = new Date().toISOString();
    }

    return patch;
  }

  async function requireCycle(id: string): Promise<TestCycle> {
    const cycle = await store.get(id);
    if (!cycle) {
      throw new TestCycleError(404, `No test cycle with id ${id}`);
    }
    return cycle;
  }

  return {
    async start(input) {
      const target = await suiteStore.getRunTarget(input.specId);
      if (!target) {
        throw new TestCycleError(404, `No spec with id ${input.specId}`);
      }

      const active = await store.currentForSpec(input.specId);
      if (active) {
        return { cycle: active, created: false };
      }

      const cycle = await store.create({
        specId: input.specId,
        specVersion: target.specVersion,
        createdBy: input.createdBy,
        ...(input.metadata ? { metadata: input.metadata } : {}),
      });

      if (!cycle) {
        throw new TestCycleError(404, `No spec with id ${input.specId}`);
      }

      await suiteStore.setSpecStage?.(input.specId, "red", input.createdBy);

      return { cycle, created: true };
    },

    async runStage(input) {
      const cycle = await requireCycle(input.cycleId);

      if (cycle.status === "complete") {
        throw new TestCycleError(
          409,
          "This test cycle is already complete. Start a new one to keep going.",
        );
      }
      if (cycle.status === "abandoned") {
        throw new TestCycleError(
          409,
          "This test cycle was abandoned. Start a new one to keep going.",
        );
      }
      if (!canRunStage(cycle.status, input.stage)) {
        const expected = stageForCycleStatus(cycle.status);
        throw new TestCycleError(
          422,
          expected
            ? `Stage ${input.stage} is not next; run stage ${expected}.`
            : `Stage ${input.stage} cannot run from status ${cycle.status}.`,
        );
      }

      const target = await suiteStore.getRunTarget(cycle.specId);
      if (!target) {
        throw new TestCycleError(404, "The spec for this test cycle no longer exists.");
      }

      if (
        input.stage !== "red" &&
        !sameVersion(cycle.specVersion, target.specVersion)
      ) {
        await store.update(cycle.id, { status: "stale" });
        throw new TestCycleError(
          409,
          `The spec changed to version ${target.specVersion} after the red run ` +
            `(version ${cycle.specVersion}). Restart the cycle with a fresh red run.`,
        );
      }

      await suiteStore.setSpecStage?.(cycle.specId, input.stage, input.triggeredBy);

      const run = await suiteRuns.run({
        specId: cycle.specId,
        env: input.env,
        environment: input.environment,
        baseUrl: input.baseUrl,
        resolver: input.resolver,
        triggeredBy: input.triggeredBy,
      });

      if (!run) {
        throw new TestCycleError(404, "The spec for this test cycle no longer exists.");
      }

      await store.attachRun(cycle.id, run.id);
      const updated = await store.update(cycle.id, nextAfterRun(input.stage, run));

      if (!updated) {
        throw new TestCycleError(404, `No test cycle with id ${cycle.id}`);
      }

      await suiteStore.setSpecStage?.(
        cycle.specId,
        stageForNextStatus(updated.status, input.stage),
        input.triggeredBy,
      );

      return { cycle: updated, run };
    },

    get(id) {
      return store.get(id);
    },

    currentForSpec(specId) {
      return store.currentForSpec(specId);
    },

    list(filters = {}) {
      return store.list(filters);
    },

    async abandon(id) {
      const cycle = await requireCycle(id);
      if (cycle.status === "abandoned") {
        return cycle;
      }
      if (cycle.status === "complete") {
        throw new TestCycleError(409, "A complete test cycle cannot be abandoned.");
      }
      const updated = await store.update(id, {
        status: "abandoned",
        abandonedAt: new Date().toISOString(),
      });
      if (!updated) {
        throw new TestCycleError(404, `No test cycle with id ${id}`);
      }
      return updated;
    },

    async statusForSpec(specId) {
      const current = await store.currentForSpec(specId);
      const latest = current ?? (await store.latestForSpec(specId));
      const active = current ?? latest;
      return {
        current,
        latest,
        next: active
          ? nextCycleAction({
              status: active.status,
              verdict: testCycleVerdict({
                status: active.status,
                redRun: active.redRun,
              }),
            })
          : "Start a test cycle to begin.",
      };
    },
  };
}
