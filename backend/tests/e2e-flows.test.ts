import { describe, expect, it, mock } from "bun:test";
import { Hono } from "hono";

import {
  defaultFlowName,
  describeFlowFailure,
  describeSkippedStep,
  emptyE2eFlowRunProgress,
  E2E_FLOW_RUN_STATUSES,
  E2E_FLOW_STEP_RUN_STATUSES,
  flowProgressPercent,
  isE2eFlowStepKind,
  normaliseFlowKey,
  resolveFlowOutcome,
  stepStatusFromRun,
  summariseE2eFlowRuns,
} from "../src/lib/e2e-flow-model";
import {
  e2eFlowSchema,
  e2eFlowUpdateSchema,
  describeE2eFlowIssues,
} from "../src/lib/e2e-flow-validation";
import { createE2eFlowRunService } from "../src/lib/e2e-flow-run-service";
import { e2eFlowRoutes } from "../src/routes/e2e-flows";
import type { AppBindings, VerifyToken } from "../src/types";


function flowPayload(overrides: Record<string, unknown> = {}) {
  return {
    key: "checkout",
    name: "Checkout",
    description: null,
    env: { tenant_id: "t1" },
    metadata: {},
    steps: [{ kind: "spec", specId: "cy1" }],
    ...overrides,
  };
}

const USER = { subject: "user-1", groups: ["nyawit-admins"], claims: {} };

const verifyToken: VerifyToken = async (token) => {
  if (token !== "good") {
    throw new Error("bad token");
  }
  return USER;
};

const PORTAL_GROUPS = ["nyawit-admins"];

describe("flow model", () => {
  it("normalises a key into a slug", () => {
    expect(normaliseFlowKey("Checkout Flow")).toBe("checkout-flow");
    expect(normaliseFlowKey("  checkout.flow  ")).toBe("checkout.flow");
    expect(normaliseFlowKey("--checkout--")).toBe("checkout");
  });

  it("derives a readable name from the key", () => {
    expect(defaultFlowName("checkout-flow")).toBe("Checkout flow");
    expect(defaultFlowName("")).toBe("Untitled flow");
  });

  it("accepts only the spec step kind", () => {
    expect(isE2eFlowStepKind("spec")).toBe(true);
    expect(isE2eFlowStepKind("database")).toBe(false);
    expect(isE2eFlowStepKind("graphql")).toBe(false);
  });

  it("starts idle and computes a bounded completed-step percentage", () => {
    expect(emptyE2eFlowRunProgress("f1")).toEqual({
      flowId: "f1",
      status: "idle",
      totalSteps: 0,
      completedSteps: 0,
      currentStep: null,
      percent: 0,
      startedAt: null,
      updatedAt: null,
    });

    expect(flowProgressPercent(0, 4)).toBe(0);
    expect(flowProgressPercent(1, 4)).toBe(25);
    expect(flowProgressPercent(4, 4)).toBe(100);
    expect(flowProgressPercent(1, 0)).toBe(0);
    expect(flowProgressPercent(9, 4)).toBe(100);
  });

  it("maps a run status onto the flow vocabulary", () => {
    expect(stepStatusFromRun("passed")).toBe("passed");
    expect(stepStatusFromRun("failed")).toBe("failed");
    expect(stepStatusFromRun("unavailable")).toBe("unavailable");
    expect(stepStatusFromRun("queued")).toBe("errored");
    expect(stepStatusFromRun("running")).toBe("errored");
    expect(stepStatusFromRun("cancelled")).toBe("cancelled");
  });

  it("treats an empty flow as errored, never as green", () => {
    expect(resolveFlowOutcome([])).toBe("errored");
  });

  it("passes only when every step passed", () => {
    expect(resolveFlowOutcome([{ status: "passed" }, { status: "passed" }])).toBe(
      "passed",
    );
  });

  it("takes the first non-passing step's status", () => {
    expect(
      resolveFlowOutcome([
        { status: "passed" },
        { status: "failed" },
        { status: "skipped" },
      ]),
    ).toBe("failed");

    expect(
      resolveFlowOutcome([
        { status: "unavailable" },
        { status: "skipped" },
      ]),
    ).toBe("unavailable");

    expect(
      resolveFlowOutcome([{ status: "errored" }, { status: "skipped" }]),
    ).toBe("errored");
  });

  it("reads a skipped step as a gap, not as a pass", () => {
    expect(resolveFlowOutcome([{ status: "passed" }, { status: "skipped" }])).toBe(
      "errored",
    );
  });

  it("composes a failure sentence naming the step and its surface", () => {
    expect(
      describeFlowFailure({
        ordinal: 1,
        name: "Create order",
        kind: "spec",
        status: "failed",
        error: "a test failed",
      }),
    ).toBe("2. Create order (Spec) failed: a test failed");

    expect(
      describeFlowFailure({
        ordinal: 0,
        name: "Login",
        kind: "spec",
        status: "unavailable",
        error: "No runner configured",
      }),
    ).toBe(
      "1. Login (Spec) could not execute: No runner configured",
    );
  });

  it("names the step that stopped the flow on every skipped row", () => {
    expect(describeSkippedStep({ ordinal: 1, name: "Create order" })).toBe(
      "Not run: step 2 (Create order) stopped the flow.",
    );
  });

  it("folds runs into a summary with the newest status", () => {
    const summary = summariseE2eFlowRuns([
      { status: "failed" },
      { status: "passed" },
      { status: "unavailable" },
    ]);

    expect(summary.total).toBe(3);
    expect(summary.passed).toBe(1);
    expect(summary.failed).toBe(1);
    expect(summary.unavailable).toBe(1);
    expect(summary.latestStatus).toBe("failed");
  });

  it("keeps the run and step status vocabularies, including a stop", () => {
    expect([...E2E_FLOW_RUN_STATUSES]).toEqual([
      "passed",
      "failed",
      "errored",
      "unavailable",
      "cancelled",
    ]);
    expect([...E2E_FLOW_STEP_RUN_STATUSES]).toEqual([
      "passed",
      "failed",
      "errored",
      "unavailable",
      "cancelled",
      "skipped",
    ]);
  });
});

describe("flow validation", () => {
  it("accepts a well-formed flow", () => {
    const parsed = e2eFlowSchema.safeParse(flowPayload());
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.key).toBe("checkout");
      expect(parsed.data.steps).toHaveLength(1);
    }
  });

  it("normalises the key into a slug", () => {
    const parsed = e2eFlowSchema.parse(flowPayload({ key: "Checkout Flow" }));
    expect(parsed.key).toBe("checkout-flow");
  });

  it("defaults a step's pause to one second", () => {
    expect(e2eFlowSchema.parse(flowPayload()).steps[0]!.delaySeconds).toBe(1);
  });

  it("defaults a flow to the green stage and keeps an explicit one", () => {
    expect(e2eFlowSchema.parse(flowPayload()).stage).toBe("green");
    expect(e2eFlowSchema.parse(flowPayload({ stage: "red" })).stage).toBe(
      "red",
    );
    expect(
      e2eFlowSchema.safeParse(flowPayload({ stage: "blue" })).success,
    ).toBe(false);
  });

  it("leaves the stage untouched on a partial update that omits it", () => {
    expect(e2eFlowUpdateSchema.parse({}).stage).toBeUndefined();
    expect(
      e2eFlowUpdateSchema.parse({ stage: "refactor" }).stage,
    ).toBe("refactor");
  });

  it("accepts zero seconds and refuses a negative or fractional step delay", () => {
    expect(
      e2eFlowSchema.parse(
        flowPayload({ steps: [{ kind: "spec", specId: "cy1", delaySeconds: 0 }] }),
      ).steps[0]!.delaySeconds,
    ).toBe(0);

    expect(
      e2eFlowSchema.safeParse(
        flowPayload({ steps: [{ kind: "spec", specId: "cy1", delaySeconds: -1 }] }),
      ).success,
    ).toBe(false);
    expect(
      e2eFlowSchema.safeParse(
        flowPayload({ steps: [{ kind: "spec", specId: "cy1", delaySeconds: 1.5 }] }),
      ).success,
    ).toBe(false);
  });

  it("refuses a flow with no steps", () => {
    const parsed = e2eFlowSchema.safeParse(flowPayload({ steps: [] }));
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(describeE2eFlowIssues(parsed.error)).toContain(
        "A flow needs at least one step",
      );
    }
  });

  it("refuses a step with no spec", () => {
    const parsed = e2eFlowSchema.safeParse(
      flowPayload({ steps: [{ kind: "spec" }] }),
    );
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(describeE2eFlowIssues(parsed.error)).toContain(
        "steps.0.specId: A step needs a spec",
      );
    }
  });

  it("refuses a step kind other than spec", () => {
    const parsed = e2eFlowSchema.safeParse(
      flowPayload({ steps: [{ kind: "database", specId: "cy1" }] }),
    );
    expect(parsed.success).toBe(false);
  });

  it("keeps only the spec the step names", () => {
    const parsed = e2eFlowSchema.parse(
      flowPayload({
        steps: [
          { kind: "spec", specId: "cy1" },
          { kind: "spec", specId: "cy2", delaySeconds: 3 },
        ],
      }),
    );
    expect(parsed.steps[0]).toEqual({
      kind: "spec",
      specId: "cy1",
      nameOverride: null,
      delaySeconds: 1,
      metadata: {},
    });
    expect(parsed.steps[1]).toEqual({
      kind: "spec",
      specId: "cy2",
      nameOverride: null,
      delaySeconds: 3,
      metadata: {},
    });
  });

  it("keeps a partial update partial", () => {
    const parsed = e2eFlowUpdateSchema.safeParse({ name: "Renamed" });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.steps).toBeUndefined();
    }
  });
});

describe("flow run service", () => {
  function makeStore(options: {
    steps: readonly {
      kind: "spec";
      label: string;
      specId?: string | null;
      delaySeconds?: number;
    }[];
  }) {
    const recorded: unknown[] = [];

    return {
      recorded,
      store: {
        getRunTarget: async () => ({
          flowId: "f1",
          flowKey: "checkout",
          flowName: "Checkout",
          flowEnv: { tenant_id: "flow-tenant", shared: "flow" },
          steps: options.steps.map((step, index) => ({
            stepId: `s${index}`,
            ordinal: index,
            kind: step.kind,
            specId:
              step.specId === undefined ? `cy-${index}` : step.specId,
            label: step.label,
            target: `${step.kind}-target`,
            delaySeconds: step.delaySeconds ?? 0,
          })),
        }),
        recordRun: async (input: unknown) => {
          recorded.push(input);
          const payload = input as {
            result: {
              status: string;
              steps: { ordinal: number; name: string; status: string }[];
            };
          };
          return {
            id: "run-1",
            ...payload.result,
            steps: payload.result.steps.map((step, index) => ({
              id: `rs${index}`,
              ...step,
              kind: "spec",
              target: null,
              durationMs: null,
              error: null,
              suiteRunId: null,
            })),
          } as never;
        },
      } as never,
    };
  }

  it("runs every step in order and passes when all pass", async () => {
    const order: string[] = [];
    const { store, recorded } = makeStore({
      steps: [
        { kind: "spec", label: "Create" },
        { kind: "spec", label: "Verify" },
      ],
    });

    const suiteRuns = {
      kind: "http" as const,
      running: () => false,
      run: async ({ specId }: { specId: string }) => {
        order.push(specId);
        return { id: "cyrun-1", status: "passed", durationMs: 100, failedTests: 0, totalTests: 1, error: null } as never;
      },
    };

    const service = createE2eFlowRunService({
      store,
      suiteRuns: suiteRuns as never,
    });

    const run = await service.run({ flowId: "f1", triggeredBy: "user-1" });

    expect(order).toEqual(["cy-0", "cy-1"]);
    expect(run?.status).toBe("passed");

    const payload = recorded[0] as {
      result: { status: string; steps: { status: string; suiteRunId: string | null }[] };
    };
    expect(payload.result.status).toBe("passed");
    expect(payload.result.steps.map((step) => step.status)).toEqual([
      "passed",
      "passed",
    ]);
    expect(payload.result.steps[0]!.suiteRunId).toBe("cyrun-1");
  });

  it("waits each step's own delay between specs, but not before the first", async () => {
    const waits: number[] = [];
    const { store } = makeStore({
      steps: [
        { kind: "spec", label: "Create", delaySeconds: 9 },
        { kind: "spec", label: "Verify", delaySeconds: 2 },
        { kind: "spec", label: "Checkout", delaySeconds: 5 },
      ],
    });

    const suiteRuns = {
      kind: "http" as const,
      running: () => false,
      run: async () =>
        ({ id: "cyrun-1", status: "passed", durationMs: 1, failedTests: 0, totalTests: 1, error: null }) as never,
    };

    const service = createE2eFlowRunService({
      store,
      suiteRuns: suiteRuns as never,
      sleep: async (ms) => {
        waits.push(ms);
      },
    });

    await service.run({ flowId: "f1", triggeredBy: null });

    expect(waits).toEqual([2000, 5000]);
  });

  it("does not wait after a failure because the remaining steps are skipped", async () => {
    const waits: number[] = [];
    const { store } = makeStore({
      steps: [
        { kind: "spec", label: "Create" },
        { kind: "spec", label: "Verify", delaySeconds: 1 },
        { kind: "spec", label: "Checkout", delaySeconds: 4 },
      ],
    });

    const suiteRuns = {
      kind: "http" as const,
      running: () => false,
      run: async ({ specId }: { specId: string }) =>
        (specId === "cy-1"
          ? ({ id: "cyrun-2", status: "failed", durationMs: 1, failedTests: 1, totalTests: 1, failedTestName: "Verify total", error: null } as never)
          : ({ id: "cyrun-1", status: "passed", durationMs: 1, failedTests: 0, totalTests: 1, error: null } as never)),
    };

    const service = createE2eFlowRunService({
      store,
      suiteRuns: suiteRuns as never,
      sleep: async (ms) => {
        waits.push(ms);
      },
    });

    await service.run({ flowId: "f1", triggeredBy: null });

    expect(waits).toEqual([1000]);
  });

  it("stops at the first failure and records the rest as skipped", async () => {
    const calls: string[] = [];
    const { store, recorded } = makeStore({
      steps: [
        { kind: "spec", label: "Create" },
        { kind: "spec", label: "Assert" },
        { kind: "spec", label: "Checkout" },
      ],
    });

    const suiteRuns = {
      kind: "http" as const,
      running: () => false,
      run: async ({ specId }: { specId: string }) => {
        calls.push(specId);
        return specId === "cy-0"
          ? ({ id: "cyrun-1", status: "passed", durationMs: 10, failedTests: 0, totalTests: 1, error: null } as never)
          : ({ id: "cyrun-2", status: "failed", durationMs: 10, failedTests: 1, totalTests: 3, failedTestName: "Assert total", error: null } as never);
      },
    };

    const service = createE2eFlowRunService({
      store,
      suiteRuns: suiteRuns as never,
    });

    const run = await service.run({ flowId: "f1", triggeredBy: null });

    expect(calls).toEqual(["cy-0", "cy-1"]);
    expect(run?.status).toBe("failed");

    const payload = recorded[0] as {
      result: {
        status: string;
        failedStepName: string | null;
        error: string | null;
        steps: { status: string; error: string | null }[];
      };
    };

    expect(payload.result.steps.map((step) => step.status)).toEqual([
      "passed",
      "failed",
      "skipped",
    ]);
    expect(payload.result.failedStepName).toBe("Assert");
    expect(payload.result.error).toContain("2. Assert (Spec) failed");
    expect(payload.result.error).toContain("1 of 3 tests failed");
    expect(payload.result.steps[2]!.error).toContain("Not run: step 2 (Assert)");
  });

  it("shares one dynamic value across every step of the run", async () => {
    const { store } = makeStore({
      steps: [
        { kind: "spec", label: "Create" },
        { kind: "spec", label: "Verify" },
      ],
    });

    const runSeen: Record<string, string>[] = [];

    const suiteRuns = {
      kind: "http" as const,
      running: () => false,
      run: async ({ env }: { env: Record<string, string> }) => {
        runSeen.push(env);
        return { id: "cyrun-1", status: "passed", durationMs: 1, failedTests: 0, totalTests: 1, error: null } as never;
      },
    };

    const service = createE2eFlowRunService({
      store,
      suiteRuns: suiteRuns as never,
    });

    await service.run({
      flowId: "f1",
      env: { ORDER_NO: "PO-{{RANDTIME}}" },
      triggeredBy: null,
    });

    expect(runSeen[0]!.ORDER_NO).toMatch(/^PO-\d{13}$/);
    expect(runSeen[1]!.ORDER_NO).toBe(runSeen[0]!.ORDER_NO);
    expect(runSeen[0]!.ORDER_NO).not.toContain("{{");
  });

  it("merges the flow env over every step's own, with the request winning last", async () => {
    const seen: Record<string, string>[] = [];
    const { store } = makeStore({ steps: [{ kind: "spec", label: "Create" }] });

    const suiteRuns = {
      kind: "http" as const,
      running: () => false,
      run: async ({ env }: { env: Record<string, string> }) => {
        seen.push(env);
        return { id: "cyrun-1", status: "passed", durationMs: 1, failedTests: 0, totalTests: 1, error: null } as never;
      },
    };

    const service = createE2eFlowRunService({
      store,
      suiteRuns: suiteRuns as never,
    });

    await service.run({
      flowId: "f1",
      env: { tenant_id: "request-tenant", extra: "yes" },
      triggeredBy: null,
    });

    expect(seen[0]).toEqual({
      tenant_id: "request-tenant",
      shared: "flow",
      extra: "yes",
    });
  });

  it("records an errored step when its spec was deleted, without running it", async () => {
    const { store, recorded } = makeStore({
      steps: [
        { kind: "spec", label: "Gone", specId: null },
        { kind: "spec", label: "Verify" },
      ],
    });

    const suiteRuns = { kind: "http" as const, running: () => false, run: mock(async () => null) };

    const service = createE2eFlowRunService({
      store,
      suiteRuns: suiteRuns as never,
    });

    const run = await service.run({ flowId: "f1", triggeredBy: null });

    expect(run?.status).toBe("errored");
    expect(suiteRuns.run).not.toHaveBeenCalled();

    const payload = recorded[0] as {
      result: { steps: { status: string; error: string | null }[] };
    };
    expect(payload.result.steps[0]!.status).toBe("errored");
    expect(payload.result.steps[0]!.error).toContain("was deleted");
    expect(payload.result.steps[1]!.status).toBe("skipped");
  });

  it("joins an in-flight run instead of starting a second journey", async () => {
    const { store } = makeStore({ steps: [{ kind: "spec", label: "Create" }] });

    let resolve: (() => void) | undefined;
    const gate = new Promise<void>((r) => {
      resolve = r;
    });
    let executions = 0;

    const suiteRuns = {
      kind: "http" as const,
      running: () => false,
      run: async () => {
        executions += 1;
        await gate;
        return { id: "cyrun-1", status: "passed", durationMs: 1, failedTests: 0, totalTests: 1, error: null } as never;
      },
    };

    const service = createE2eFlowRunService({
      store,
      suiteRuns: suiteRuns as never,
    });

    const first = service.run({ flowId: "f1", triggeredBy: null });
    const second = service.run({ flowId: "f1", triggeredBy: null });

    resolve?.();
    await Promise.all([first, second]);

    expect(executions).toBe(1);
  });

  it("publishes the running step and completed-step percentage while in flight", async () => {
    const { store } = makeStore({
      steps: [
        { kind: "spec", label: "Create" },
        { kind: "spec", label: "Verify" },
      ],
    });

    let started: () => void = () => {};
    let release: () => void = () => {};
    const startedGate = new Promise<void>((resolve) => {
      started = resolve;
    });
    const releaseGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let calls = 0;

    const suiteRuns = {
      kind: "http" as const,
      running: () => false,
      run: async () => {
        calls += 1;
        if (calls === 1) {
          started();
          await releaseGate;
        }
        return { id: `cyrun-${calls}`, status: "passed", durationMs: 10, failedTests: 0, totalTests: 1, error: null } as never;
      },
    };

    const service = createE2eFlowRunService({
      store,
      suiteRuns: suiteRuns as never,
    });

    expect(service.progress("f1").status).toBe("idle");

    const running = service.run({ flowId: "f1", triggeredBy: null });
    await startedGate;

    const mid = service.progress("f1");
    expect(mid.status).toBe("running");
    expect(mid.totalSteps).toBe(2);
    expect(mid.completedSteps).toBe(0);
    expect(mid.percent).toBe(0);
    expect(mid.currentStep).toEqual({
      ordinal: 0,
      name: "Create",
      target: "spec-target",
    });

    release();
    await running;

    const finished = service.progress("f1");
    expect(finished.status).toBe("finished");
    expect(finished.completedSteps).toBe(2);
    expect(finished.percent).toBe(100);
    expect(finished.currentStep).toBeNull();
  });

  it("stops the current step and records the rest as skipped", async () => {
    const { store, recorded } = makeStore({
      steps: [
        { kind: "spec", label: "Create" },
        { kind: "spec", label: "Verify" },
        { kind: "spec", label: "Checkout" },
      ],
    });

    let started!: () => void;
    let release!: () => void;
    const startedGate = new Promise<void>((resolve) => {
      started = resolve;
    });
    const releaseGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const cancelledSpecs: string[] = [];

    const suiteRuns = {
      kind: "http" as const,
      running: () => false,
      run: async () => {
        started();
        await releaseGate;
        return {
          id: "cyrun-1",
          status: "cancelled",
          durationMs: 5,
          failedTests: 0,
          totalTests: 0,
          error: "The run was stopped before it finished.",
        } as never;
      },
      cancel: async (specId: string) => {
        cancelledSpecs.push(specId);
        release();
        return true;
      },
    };

    const service = createE2eFlowRunService({
      store,
      suiteRuns: suiteRuns as never,
    });

    const running = service.run({ flowId: "f1", triggeredBy: null });
    await startedGate;

    expect(await service.cancel("f1")).toBe(true);
    expect(cancelledSpecs[0]).toBe("cy-0");

    const run = await running;
    expect(run?.status).toBe("cancelled");

    const payload = recorded[0] as {
      result: {
        status: string;
        error: string | null;
        steps: { status: string; error: string | null }[];
      };
    };
    expect(payload.result.status).toBe("cancelled");
    expect(payload.result.steps.map((step) => step.status)).toEqual([
      "cancelled",
      "skipped",
      "skipped",
    ]);
    expect(payload.result.error).toContain("stopped at step 1 (Create)");
    expect(payload.result.steps[1]!.error).toContain("flow was stopped");
  });

  it("wakes the inter-step pause so a stop does not wait out the delay", async () => {
    const { store, recorded } = makeStore({
      steps: [
        { kind: "spec", label: "Create" },
        { kind: "spec", label: "Verify", delaySeconds: 5 },
      ],
    });

    let delayStarted!: () => void;
    const delayGate = new Promise<void>((resolve) => {
      delayStarted = resolve;
    });
    const never = new Promise<void>(() => {});
    const run = mock(async () =>
      ({ id: "cyrun-1", status: "passed", durationMs: 1, failedTests: 0, totalTests: 1, error: null }) as never,
    );

    const suiteRuns = {
      kind: "http" as const,
      running: () => false,
      run,
      cancel: mock(async () => true),
    };

    const service = createE2eFlowRunService({
      store,
      suiteRuns: suiteRuns as never,
      sleep: async () => {
        delayStarted();
        await never;
      },
    });

    const running = service.run({ flowId: "f1", triggeredBy: null });
    await delayGate;

    expect(await service.cancel("f1")).toBe(true);
    const finished = await running;

    expect(finished?.status).toBe("cancelled");
    expect(run).toHaveBeenCalledTimes(1);
    const payload = recorded[0] as {
      result: { steps: { status: string }[] };
    };
    expect(payload.result.steps.map((step) => step.status)).toEqual([
      "passed",
      "skipped",
    ]);
  });

  it("reports false when cancelling an idle flow", async () => {
    const { store } = makeStore({ steps: [{ kind: "spec", label: "Create" }] });
    const suiteRuns = { kind: "http" as const, running: () => false, run: mock(async () => null) };
    const service = createE2eFlowRunService({
      store,
      suiteRuns: suiteRuns as never,
    });

    expect(await service.cancel("f1")).toBe(false);
  });

  it("returns null when the flow does not exist", async () => {
    const store = { getRunTarget: async () => null, recordRun: mock(async () => null) };
    const suiteRuns = { kind: "http" as const, running: () => false, run: mock(async () => null) };

    const service = createE2eFlowRunService({
      store: store as never,
      suiteRuns: suiteRuns as never,
    });

    expect(await service.run({ flowId: "missing", triggeredBy: null })).toBeNull();
  });
});

describe("flow routes", () => {
  function makeRoute(stubs: {
    flows?: Record<string, unknown>;
    suiteSpecs?: readonly {
      id: string;
      suiteId: string;
      name: string;
      suiteKey: string;
      path: string;
    }[];
  } = {}) {
    const store = {
      listFlows: mock(async () => []),
      getFlow: mock(async (id: string) =>
        id === "checkout" || id === "f1"
          ? {
              id: "f1",
              key: "checkout",
              name: "Checkout",
              description: null,
              stepCount: 1,
              lastStatus: null,
              lastRunAt: null,
              createdAt: null,
              updatedAt: null,
              env: {},
              metadata: {},
              steps: [],
              createdBy: null,
              updatedBy: null,
            }
          : null,
      ),
      createFlow: mock(async () => ({ id: "f1" })),
      replaceFlow: mock(async () => ({ id: "f1" })),
      deleteFlow: mock(async () => true),
      getRunTarget: mock(async () => null),
      listRuns: mock(async () => []),
      getRun: mock(async () => null),
      recordRun: mock(async () => null),
      deleteRun: mock(async () => true),
      runSummaries: mock(async () => new Map()),
      ...stubs.flows,
    };

    const suiteStore = {
      listSuites: mock(async () => [
        { id: "suite1", key: "demo", name: "Demo", specCount: 1 },
      ]),
      listSpecs: mock(async () =>
        (stubs.suiteSpecs ?? [
          {
            id: "cy1",
            suiteId: "suite1",
            name: "Reserve Stock",
            suiteKey: "demo",
            path: "e2e/reserveStock.spec.ts",
          },
        ]).map((spec) => ({ ...spec, lastStatus: null })),
      ),
      getSpec: mock(async (id: string) =>
        id === "cy1"
          ? { id: "cy1", name: "Reserve Stock", suiteKey: "demo", path: "e2e/x.spec.ts" }
          : null,
      ),
    };

    const runner = {
      running: () => false,
      progress: mock((flowId: string) => ({
        flowId,
        status: "running",
        totalSteps: 3,
        completedSteps: 1,
        currentStep: { ordinal: 1, name: "Reserve Stock", target: null },
        percent: 33,
        startedAt: null,
        updatedAt: null,
      })),
      run: mock(async () => null),
      cancel: mock(async () => true),
    };

    const app = new Hono<AppBindings>();
    app.route(
      "/api/e2e-flows",
      e2eFlowRoutes(
        verifyToken,
        store as never,
        runner as never,
        suiteStore as never,
        PORTAL_GROUPS,
      ),
    );

    return { app, store, runner, suiteStore };
  }

  it("refuses an unauthenticated request", async () => {
    const { app } = makeRoute();
    const response = await app.request("/api/e2e-flows");

    expect(response.status).toBe(401);
  });

  it("lists flows", async () => {
    const { app, store } = makeRoute();
    const response = await app.request("/api/e2e-flows", {
      headers: { authorization: "Bearer good" },
    });

    expect(response.status).toBe(200);
    expect(store.listFlows).toHaveBeenCalled();
  });

  it("reports the live step and percentage for a running flow", async () => {
    const { app, runner } = makeRoute();
    const response = await app.request("/api/e2e-flows/f1/progress", {
      headers: { authorization: "Bearer good" },
    });

    expect(response.status).toBe(200);
    expect(runner.progress).toHaveBeenCalledWith("f1");

    const body = (await response.json()) as {
      status: string;
      percent: number;
      currentStep: { ordinal: number; name: string; target: string | null } | null;
    };
    expect(body.status).toBe("running");
    expect(body.percent).toBe(33);
    expect(body.currentStep).toEqual({ ordinal: 1, name: "Reserve Stock", target: null });
  });

  it("stops the in-flight flow", async () => {
    const { app, runner } = makeRoute();
    const response = await app.request("/api/e2e-flows/f1/cancel", {
      method: "POST",
      headers: { authorization: "Bearer good" },
    });

    expect(response.status).toBe(200);
    expect(runner.cancel).toHaveBeenCalledWith("f1");
    expect((await response.json()) as { ok: boolean; cancelled: boolean }).toEqual({
      ok: true,
      cancelled: true,
    });
  });

  it("returns the spec candidate list with composed labels", async () => {
    const { app } = makeRoute();
    const response = await app.request("/api/e2e-flows/candidates", {
      headers: { authorization: "Bearer good" },
    });

    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      suites: { id: string; key: string; name: string; specCount: number }[];
      specs: { id: string; suiteId: string; name: string; target: string }[];
    };

    expect(body.suites[0]).toEqual({
      id: "suite1",
      key: "demo",
      name: "Demo",
      specCount: 1,
    });
    expect(body.specs[0]).toEqual({
      id: "cy1",
      suiteId: "suite1",
      name: "Reserve Stock",
      target: "demo · e2e/reserveStock.spec.ts",
    });
  });

  it("answers 422 for a flow with no steps", async () => {
    const { app } = makeRoute();
    const response = await app.request("/api/e2e-flows", {
      method: "POST",
      headers: { authorization: "Bearer good", "content-type": "application/json" },
      body: JSON.stringify(flowPayload({ steps: [] })),
    });

    expect(response.status).toBe(422);
    expect(await response.text()).toContain("A flow needs at least one step");
  });

  it("answers 422 naming the step whose spec is unknown", async () => {
    const { app } = makeRoute();
    const response = await app.request("/api/e2e-flows", {
      method: "POST",
      headers: { authorization: "Bearer good", "content-type": "application/json" },
      body: JSON.stringify(
        flowPayload({ steps: [{ kind: "spec", specId: "missing" }] }),
      ),
    });

    expect(response.status).toBe(422);
    expect(await response.text()).toContain("steps.0.specId");
  });

  it("creates a valid flow", async () => {
    const { app, store } = makeRoute();
    const response = await app.request("/api/e2e-flows", {
      method: "POST",
      headers: { authorization: "Bearer good", "content-type": "application/json" },
      body: JSON.stringify(flowPayload()),
    });

    expect(response.status).toBe(201);
    expect(store.createFlow).toHaveBeenCalled();
  });

  it("answers 404 for an unknown flow", async () => {
    const { app } = makeRoute();
    const response = await app.request("/api/e2e-flows/missing", {
      headers: { authorization: "Bearer good" },
    });

    expect(response.status).toBe(404);
  });

  it("answers 404 when running an unknown flow", async () => {
    const { app } = makeRoute();
    const response = await app.request("/api/e2e-flows/missing/run", {
      method: "POST",
      headers: { authorization: "Bearer good" },
    });

    expect(response.status).toBe(404);
  });

  it("reads /runs as the collection, not as a flow named runs", async () => {
    const { app, store } = makeRoute();
    const response = await app.request("/api/e2e-flows/runs", {
      headers: { authorization: "Bearer good" },
    });

    expect(response.status).toBe(200);
    expect(store.listRuns).toHaveBeenCalled();
    expect(store.getFlow).not.toHaveBeenCalled();
  });
});
