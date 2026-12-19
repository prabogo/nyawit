import { describe, expect, it, spyOn } from "bun:test";

import { createE2eFlowRunService } from "../src/lib/e2e-flow-run-service";
import type { E2eFlowRunStepInput } from "../src/lib/e2e-flow-store";
import type { Run } from "../src/lib/suite-model";

type StepInput = {
  ordinal: number;
  kind: "spec";
  specId: string | null;
  label: string;
  target: string | null;
  delaySeconds: number;
};

type RecordedInput = {
  result: {
    status: string;
    env?: Record<string, string>;
    error?: string | null;
    steps: E2eFlowRunStepInput[];
  };
};

type RecordedRun = RecordedInput["result"] & { id: string };

function makeHarness(options: {
  steps?: StepInput[];
  flowIdGetter?: () => string;
  run?: (specId: string) => Promise<Run | null>;
  sleep?: (ms: number) => Promise<void>;
  recordRun?: (input: RecordedInput) => Promise<RecordedRun>;
  flowEnv?: Record<string, string>;
  flowEnvByEnvironment?: Record<string, Record<string, string>>;
} = {}) {
  const recorded: RecordedInput[] = [];
  const steps =
    options.steps ??
    [
      {
        ordinal: 0,
        kind: "spec",
        specId: "spec_0",
        label: "Create",
        target: "target",
        delaySeconds: 0,
      },
    ];
  const target: Record<string, unknown> = {
    flowKey: "checkout",
    flowName: "Checkout",
    flowEnv: options.flowEnv ?? {},
    flowEnvByEnvironment: options.flowEnvByEnvironment ?? {},
    flowStage: "green",
    steps,
  };
  if (options.flowIdGetter) {
    Object.defineProperty(target, "flowId", {
      get: options.flowIdGetter,
      enumerable: true,
    });
  } else {
    target.flowId = "f1";
  }

  const recordedSteps = (stepsInput: E2eFlowRunStepInput[]) =>
    stepsInput.map((step, index) => ({
      id: `rs${index}`,
      ...step,
    }));

  const store = {
    getRunTarget: async () => target,
    recordRun: async (input: RecordedInput) => {
      recorded.push(input);
      if (options.recordRun) return options.recordRun(input);
      return {
        id: "run-1",
        ...input.result,
        steps: recordedSteps(input.result.steps),
      };
    },
  };

  const suiteRuns = {
    kind: "http" as const,
    running: () => false,
    run: async ({ specId }: { specId: string }) => {
      if (options.run) return options.run(specId);
      return {
        id: `cyrun-${specId}`,
        status: "passed",
        durationMs: 5,
        failedTests: 0,
        totalTests: 1,
        error: null,
      } as Run;
    },
    cancel: async () => true,
  };

  const service = createE2eFlowRunService({
    store: store as never,
    suiteRuns: suiteRuns as never,
    ...(options.sleep ? { sleep: options.sleep } : {}),
  });

  return { service, store, recorded, target };
}

function runWith(overrides: Partial<Run>): Run {
  return {
    id: "r1",
    status: "passed",
    durationMs: 5,
    error: null,
    failedTests: 0,
    totalTests: 1,
    failedTestName: null,
    ...overrides,
  } as Run;
}

describe("flow run service coverage branches", () => {
  it("uses the default sleep between delayed steps", async () => {
    const steps: StepInput[] = [
      { ordinal: 0, kind: "spec", specId: "s0", label: "One", target: null, delaySeconds: 0 },
      { ordinal: 1, kind: "spec", specId: "s1", label: "Two", target: null, delaySeconds: 0.001 },
    ];
    const { service, recorded } = makeHarness({ steps });
    const run = await service.run({ flowId: "f1", triggeredBy: null });
    expect(run?.status).toBe("passed");
    expect(recorded[0]!.result.steps).toHaveLength(2);
  });

  it("returns quietly when progress entries are missing", async () => {
    let calls = 0;
    const { service, recorded } = makeHarness({
      flowIdGetter: () => {
        calls += 1;
        return calls === 1 ? "f1" : "missing";
      },
    });
    const run = await service.run({ flowId: "f1", triggeredBy: null });
    expect(run?.status).toBe("passed");
    expect(recorded).toHaveLength(1);
  });

  it("skips waiting when a cancellation was already requested", async () => {
    let triggered = false;
    const holder: { cancel?: () => Promise<boolean> } = {};
    const delayed = {
      ordinal: 1,
      kind: "spec" as const,
      specId: "s1",
      label: "Second",
      target: null,
      get delaySeconds() {
        if (!triggered) {
          triggered = true;
          void holder.cancel?.();
        }
        return 5;
      },
    };
    const steps: StepInput[] = [
      { ordinal: 0, kind: "spec", specId: "s0", label: "One", target: null, delaySeconds: 0 },
      delayed,
    ];
    const harness = makeHarness({ steps });
    holder.cancel = () => harness.service.cancel("f1");
    const run = await harness.service.run({ flowId: "f1", triggeredBy: null });
    expect(run?.status).toBe("cancelled");
    expect(harness.recorded[0]!.result.error).toContain("stopped at step 2 (Second)");
  });

  it("ignores a second wake of the delay waiter", async () => {
    let releaseSleep!: () => void;
    let sleepStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      sleepStarted = resolve;
    });
    const steps: StepInput[] = [
      { ordinal: 0, kind: "spec", specId: "s0", label: "One", target: null, delaySeconds: 0 },
      { ordinal: 1, kind: "spec", specId: "s1", label: "Two", target: null, delaySeconds: 5 },
    ];
    const { service, recorded } = makeHarness({
      steps,
      sleep: () => {
        sleepStarted();
        return new Promise<void>((resolve) => {
          releaseSleep = resolve;
        });
      },
    });
    const pending = service.run({ flowId: "f1", triggeredBy: null });
    await started;
    expect(service.running("f1")).toBe(true);
    expect(await service.cancel("f1")).toBe(true);
    const run = await pending;
    expect(run?.status).toBe("cancelled");
    expect(service.running("f1")).toBe(false);
    releaseSleep();
    await Promise.resolve();
    await Promise.resolve();
    expect(recorded[0]!.result.steps[1]!.status).toBe("skipped");
  });

  it("formats every step failure outcome", async () => {
    const cases: Array<{ run: Run | null; expected: string; status: "failed" | "errored" | "cancelled" }> = [
      {
        run: null,
        expected: "no longer exists",
        status: "errored",
      },
      {
        run: runWith({ status: "failed", failedTests: 1, totalTests: 1, failedTestName: null }),
        expected: "1 of 1 test failed.",
        status: "failed",
      },
      {
        run: runWith({ status: "failed", failedTests: 1, totalTests: 2, failedTestName: "Bad" }),
        expected: '1 of 2 tests failed — "Bad".',
        status: "failed",
      },
      {
        run: runWith({ status: "errored", error: "custom failure" }),
        expected: "custom failure",
        status: "errored",
      },
      {
        run: runWith({ status: "cancelled", error: null }),
        expected: "The run was stopped before it finished.",
        status: "cancelled",
      },
      {
        run: runWith({ status: "errored", error: null, failedTests: 0, totalTests: 0 }),
        expected: "The spec matched no tests, so nothing was asserted.",
        status: "errored",
      },
      {
        run: runWith({ status: "errored", error: null, failedTests: 0, totalTests: 2 }),
        expected: "The run ended as errored.",
        status: "errored",
      },
    ];

    for (const entry of cases) {
      const { service, recorded } = makeHarness({
        run: async () => entry.run,
      });
      const run = await service.run({ flowId: "f1", triggeredBy: null });
      expect(run?.status).toBe(entry.status);
      expect(recorded[0]!.result.steps[0]!.error).toContain(entry.expected);
    }
  });

  it("reports an empty flow as errored with an explanation", async () => {
    const { service, recorded } = makeHarness({ steps: [] });
    const run = await service.run({ flowId: "f1", triggeredBy: null });
    expect(run?.status).toBe("errored");
    expect(recorded[0]!.result.error).toBe(
      "This flow has no steps, so there was nothing to execute.",
    );
  });

  it("expires finished progress and keeps running flags current", async () => {
    let release!: () => void;
    let started!: () => void;
    const startedGate = new Promise<void>((resolve) => {
      started = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { service } = makeHarness({
      run: async () => {
        started();
        await gate;
        return runWith({ status: "passed" });
      },
    });
    const pending = service.run({ flowId: "f1", triggeredBy: null });
    await startedGate;
    expect(service.running("f1")).toBe(true);
    expect(service.progress("f1").status).toBe("running");
    release();
    await pending;
    expect(service.running("f1")).toBe(false);
    expect(service.progress("f1").status).toBe("finished");

    const nowSpy = spyOn(Date, "now").mockReturnValue(Date.now() + 6 * 60_000);
    try {
      expect(service.progress("f1")).toEqual({
        flowId: "f1",
        status: "idle",
        totalSteps: 0,
        completedSteps: 0,
        currentStep: null,
        percent: 0,
        startedAt: null,
        updatedAt: null,
      });
      expect(service.progress("f1").status).toBe("idle");
    } finally {
      nowSpy.mockRestore();
    }
  });

  it("finishes progress when recording a run throws", async () => {
    const { service } = makeHarness({
      recordRun: async () => {
        throw new Error("write failed");
      },
    });
    let failure: unknown;
    try {
      await service.run({ flowId: "f1", triggeredBy: null });
    } catch (error) {
      failure = error;
    }
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toBe("write failed");
    expect(service.running("f1")).toBe(false);
    expect(service.progress("f1").status).toBe("finished");
  });

  it("passes flow environment layers through to steps", async () => {
    const seen: Record<string, string>[] = [];
    const steps: StepInput[] = [
      { ordinal: 0, kind: "spec", specId: "s0", label: "One", target: null, delaySeconds: 0 },
    ];
    const { service, recorded } = makeHarness({
      steps,
      flowEnv: { shared: "flow", tenant_id: "flow-ten" },
      flowEnvByEnvironment: { staging: { shared: "staging" } },
      run: async () => {
        return runWith({ status: "passed" });
      },
    });
    await service.run({
      flowId: "f1",
      environment: "staging",
      env: { extra: "yes" },
      triggeredBy: null,
    });
    expect(recorded[0]!.result.env).toEqual({
      shared: "staging",
      tenant_id: "flow-ten",
      extra: "yes",
    });
    expect(seen).toHaveLength(0);
  });
});
