import { describe, expect, it } from "bun:test";

import type {
  E2eFlowRunProgress,
  E2eFlowRunRef,
  E2eFlowRunSummary,
} from "../src/lib/flow-api";
import {
  DEFAULT_FLOW_STEP_DELAY_SECONDS,
  describeFlowFailure,
  describeFlowRunProgress,
  describeFlowStepProgress,
  describeFlowSummary,
  describeStepProgress,
  E2E_FLOW_FORM_FIELDS,
  formatEnvBlock,
  formatFlowDuration,
  flowRunReadiness,
  flowStatusLabel,
  flowStatusTone,
  flowStepStatusLabel,
  flowStepStatusTone,
  flowStepCounts,
  humaniseKey,
  parseE2eFlowForm,
  parseEnvBlock,
  stepLabel,
} from "../src/lib/flows";
import { describeFlowComposition, flowRows, flowRunRows } from "../src/lib/flow-tables";
import type { E2eFlowRef } from "../src/lib/flow-api";


const run = (overrides: Partial<E2eFlowRunRef> = {}): E2eFlowRunRef => ({
  id: "run-1",
  flowId: "f1",
  flowKey: "checkout",
  flowName: "Checkout",
  status: "failed",
  totalSteps: 3,
  passedSteps: 1,
  failedSteps: 1,
  skippedSteps: 1,
  durationMs: 12_000,
  failedStepName: "Assert total",
  error: "2. Assert total (Spec) failed: 1 of 3 tests failed.",
  triggeredBy: "user-1",
  startedAt: "2026-03-01T08:00:00.000Z",
  finishedAt: "2026-03-01T08:00:12.000Z",
  createdAt: "2026-03-01T08:00:00.000Z",
  ...overrides,
});

const flow = (overrides: Partial<E2eFlowRef> = {}): E2eFlowRef => ({
  id: "f1",
  key: "checkout",
  name: "Checkout",
  description: "Places an order, then verifies the row.",
  stepCount: 3,
  lastStatus: "passed",
  lastRunAt: "2026-03-01T08:00:00.000Z",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-02-01T10:00:00.000Z",
  ...overrides,
});

describe("flow labels", () => {
  it("labels a run status from the catalogue", () => {
    expect(flowStatusLabel("passed")).toBe("Passed");
    expect(flowStatusLabel("unavailable")).toBe("Not executable");
    expect(flowStatusLabel("cancelled")).toBe("Cancelled");
    expect(flowStatusLabel(null)).toBe("Unknown");
  });

  it("keeps the step vocabulary distinct from the run vocabulary", () => {
    expect(flowStepStatusLabel("skipped")).toBe("Skipped");
    expect(flowStepStatusLabel("unavailable")).toBe("Not executable");
    expect(flowStepStatusLabel("cancelled")).toBe("Cancelled");
  });

  it("tones an unavailable flow as muted, never warning", () => {
    expect(flowStatusTone("unavailable")).toBe("muted");
    expect(flowStepStatusTone("unavailable")).toBe("muted");
    expect(flowStatusTone("cancelled")).toBe("muted");
    expect(flowStepStatusTone("cancelled")).toBe("muted");
  });

  it("tones a skipped step as muted rather than as a problem", () => {
    expect(flowStepStatusTone("skipped")).toBe("muted");
    expect(flowStepStatusTone("failed")).toBe("bad");
    expect(flowStepStatusTone("errored")).toBe("warn");
  });
});

describe("flow summaries", () => {
  it("says nothing has run when the set is empty", () => {
    const summary: E2eFlowRunSummary = {
      total: 0,
      passed: 0,
      failed: 0,
      errored: 0,
      unavailable: 0,
      cancelled: 0,
      latestStatus: null,
    };
    expect(describeFlowSummary(summary)).toBe("No run yet");
  });

  it("composes a one-line summary", () => {
    expect(
      describeFlowSummary({
        total: 5,
        passed: 3,
        failed: 1,
        errored: 0,
        unavailable: 1,
        cancelled: 0,
        latestStatus: "passed",
      }),
    ).toBe("5 runs · 3 passed · 1 failed · 1 not executable");
  });

  it("names stopped runs beside the decided outcomes", () => {
    expect(
      describeFlowSummary({
        total: 2,
        passed: 1,
        failed: 0,
        errored: 0,
        unavailable: 0,
        cancelled: 1,
        latestStatus: "cancelled",
      }),
    ).toBe("2 runs · 1 passed · 1 cancelled");
  });

  it("distinguishes a stopped flow from a flow that ran everything", () => {
    expect(
      describeStepProgress({
        totalSteps: 5,
        passedSteps: 3,
        skippedSteps: 2,
        status: "failed",
      }),
    ).toBe("3 of 5 steps passed · 2 skipped");

    expect(
      describeStepProgress({
        totalSteps: 5,
        passedSteps: 3,
        skippedSteps: 0,
        status: "failed",
      }),
    ).toBe("3 of 5 steps passed");
  });

  it("says a run with no steps recorded nothing", () => {
    expect(
      describeStepProgress({
        totalSteps: 0,
        passedSteps: 0,
        skippedSteps: 0,
        status: "errored",
      }),
    ).toBe("no steps");
  });

  it("only reports a failure reason for a non-passing run", () => {
    expect(describeFlowFailure(run({ status: "passed" }))).toBeNull();
    expect(describeFlowFailure(run())).toContain("2. Assert total");
  });

  it("falls back to naming the step when no sentence was recorded", () => {
    expect(describeFlowFailure(run({ error: null }))).toBe(
      'Step "Assert total" did not pass.',
    );
  });

  it("falls back once further when nothing at all is recorded", () => {
    expect(describeFlowFailure(run({ error: null, failedStepName: null }))).toBe(
      "The flow did not produce a verdict.",
    );
  });

  it("describes progress in phases, scaled for a multi-step journey", () => {
    expect(describeFlowRunProgress(0)).toContain("Starting the flow");
    expect(describeFlowRunProgress(5_000)).toContain("steps in order");
    expect(describeFlowRunProgress(30_000)).toContain("up to a minute");
    expect(describeFlowRunProgress(120_000)).toContain("report opens");
  });

  it("names the step that is running before it talks about percentage", () => {
    const progress: E2eFlowRunProgress = {
      flowId: "f1",
      status: "running",
      totalSteps: 4,
      completedSteps: 1,
      currentStep: { ordinal: 1, name: "Verify total", target: null },
      percent: 25,
      startedAt: "2026-03-01T08:00:00.000Z",
      updatedAt: "2026-03-01T08:00:05.000Z",
    };

    expect(describeFlowStepProgress(progress)).toBe(
      "Step 2 of 4: Verify total",
    );
  });

  it("says how many steps are done between steps and once finished", () => {
    const between = {
      flowId: "f1",
      status: "running" as const,
      totalSteps: 4,
      completedSteps: 2,
      currentStep: null,
      percent: 50,
      startedAt: null,
      updatedAt: null,
    };
    expect(describeFlowStepProgress(between)).toBe("2 of 4 steps done.");

    expect(
      describeFlowStepProgress({
        ...between,
        status: "finished",
        completedSteps: 4,
        percent: 100,
      }),
    ).toBe("All 4 steps finished.");

    expect(describeFlowStepProgress(null)).toBeNull();
  });
});

describe("flow formatting", () => {
  it("formats a duration at three scales", () => {
    expect(formatFlowDuration(120)).toBe("120ms");
    expect(formatFlowDuration(1_500)).toBe("1.5s");
    expect(formatFlowDuration(125_000)).toBe("2m 05s");
    expect(formatFlowDuration(null)).toBe("—");
  });

  it("humanises a key the way the backend's default does", () => {
    expect(humaniseKey("checkout-flow")).toBe("Checkout flow");
    expect(humaniseKey("")).toBe("Untitled flow");
  });

  it("composes a step's label with the same fallback chain as the backend", () => {
    expect(
      stepLabel({ nameOverride: "Create the order", specName: "Reserve", ordinal: 0 }),
    ).toBe("Create the order");
    expect(stepLabel({ nameOverride: null, specName: "Reserve", ordinal: 0 })).toBe(
      "Reserve",
    );
    expect(stepLabel({ nameOverride: null, specName: null, ordinal: 2 })).toBe("Step 3");
  });

  it("counts a flow's steps", () => {
    expect(
      flowStepCounts([{ kind: "spec" }, { kind: "spec" }]),
    ).toEqual({ specs: 2 });

    expect(describeFlowComposition([{ kind: "spec" }, { kind: "spec" }])).toBe(
      "2 steps",
    );
    expect(describeFlowComposition([])).toBe("No steps");
  });
});

describe("flow run readiness", () => {
  const ready = { brokenSteps: 0, runnerConfigured: true };

  it("is ready for a healthy flow", () => {
    expect(flowRunReadiness({ flow: flow(), ...ready })).toEqual({
      ready: true,
      reason: null,
    });
  });

  it("refuses a flow that no longer exists", () => {
    expect(flowRunReadiness({ flow: null, ...ready }).ready).toBe(false);
  });

  it("refuses an empty flow", () => {
    const result = flowRunReadiness({
      flow: flow({ stepCount: 0 }),
      brokenSteps: 0,
      runnerConfigured: true,
    });

    expect(result.ready).toBe(false);
    expect(result.reason).toContain("has no steps");
  });

  it("refuses a flow with a deleted spec, naming how many", () => {
    const result = flowRunReadiness({ flow: flow(), ...ready, brokenSteps: 2 });

    expect(result.ready).toBe(false);
    expect(result.reason).toContain("2 steps point at a deleted spec");
  });

  it("refuses a Spec flow with no runner", () => {
    const result = flowRunReadiness({
      flow: flow(),
      brokenSteps: 0,
      runnerConfigured: false,
    });

    expect(result.ready).toBe(false);
    expect(result.reason).toContain("No runner");
  });
});

describe("flow form parsing", () => {
  function makeForm(entries: [string, string][]): FormData {
    const form = new FormData();
    for (const [key, value] of entries) {
      form.append(key, value);
    }
    return form;
  }

  it("parses an env block, skipping blanks and comments", () => {
    expect(
      parseEnvBlock(
        ["# a comment", "", "tenant_id=t1", "token=a=b", "malformed"].join("\n"),
      ),
    ).toEqual({ tenant_id: "t1", token: "a=b" });
  });

  it("round-trips an env map through the textarea format", () => {
    const env = { tenant_id: "t1", url_demo: "https://x.example.com" };
    expect(parseEnvBlock(formatEnvBlock(env))).toEqual(env);
  });

  it("defaults a step's pause to one second", () => {
    const form = makeForm([
      [E2E_FLOW_FORM_FIELDS.key, "checkout"],
      [E2E_FLOW_FORM_FIELDS.stepKind, "spec"],
      [E2E_FLOW_FORM_FIELDS.stepSpecId, "cy1"],
    ]);

    expect(parseE2eFlowForm(form).steps[0]!.delaySeconds).toBe(
      DEFAULT_FLOW_STEP_DELAY_SECONDS,
    );
  });

  it("reads a whole-second pause per step from the form", () => {
    const form = makeForm([
      [E2E_FLOW_FORM_FIELDS.key, "checkout"],
      [E2E_FLOW_FORM_FIELDS.stepKind, "spec"],
      [E2E_FLOW_FORM_FIELDS.stepSpecId, "cy1"],
      [E2E_FLOW_FORM_FIELDS.stepDelaySeconds, "3"],
    ]);

    expect(parseE2eFlowForm(form).steps[0]!.delaySeconds).toBe(3);
  });

  it("defaults a flow to green and keeps an explicit stage", () => {
    const base: [string, string][] = [
      [E2E_FLOW_FORM_FIELDS.key, "checkout"],
      [E2E_FLOW_FORM_FIELDS.stepKind, "spec"],
      [E2E_FLOW_FORM_FIELDS.stepSpecId, "cy1"],
    ];

    expect(
      parseE2eFlowForm(makeForm(base)).stage,
    ).toBe("green");
    expect(
      parseE2eFlowForm(
        makeForm([...base, [E2E_FLOW_FORM_FIELDS.stage, "refactor"]]),
      ).stage,
    ).toBe("refactor");
    expect(
      parseE2eFlowForm(
        makeForm([...base, [E2E_FLOW_FORM_FIELDS.stage, "blue"]]),
      ).stage,
    ).toBe("green");
  });

  it("zips the repeated step fields by position, preserving order", () => {
    const form = makeForm([
      [E2E_FLOW_FORM_FIELDS.key, "checkout"],
      [E2E_FLOW_FORM_FIELDS.stepKind, "spec"],
      [E2E_FLOW_FORM_FIELDS.stepSpecId, "cy1"],
      [E2E_FLOW_FORM_FIELDS.stepName, "Create the order"],
      [E2E_FLOW_FORM_FIELDS.stepDelaySeconds, "0"],
      [E2E_FLOW_FORM_FIELDS.stepKind, "spec"],
      [E2E_FLOW_FORM_FIELDS.stepSpecId, "cy2"],
      [E2E_FLOW_FORM_FIELDS.stepName, ""],
      [E2E_FLOW_FORM_FIELDS.stepDelaySeconds, "4"],
    ]);

    const payload = parseE2eFlowForm(form);

    expect(payload.steps).toEqual([
      {
        kind: "spec",
        specId: "cy1",
        nameOverride: "Create the order",
        delaySeconds: 0,
      },
      {
        kind: "spec",
        specId: "cy2",
        nameOverride: null,
        delaySeconds: 4,
      },
    ]);
  });

  it("drops the form's spare empty row instead of submitting it", () => {
    const form = makeForm([
      [E2E_FLOW_FORM_FIELDS.key, "checkout"],
      [E2E_FLOW_FORM_FIELDS.stepKind, "spec"],
      [E2E_FLOW_FORM_FIELDS.stepSpecId, ""],
      [E2E_FLOW_FORM_FIELDS.stepName, ""],
      [E2E_FLOW_FORM_FIELDS.stepDelaySeconds, "9"],
      [E2E_FLOW_FORM_FIELDS.stepKind, "spec"],
      [E2E_FLOW_FORM_FIELDS.stepSpecId, "cy1"],
      [E2E_FLOW_FORM_FIELDS.stepName, ""],
      [E2E_FLOW_FORM_FIELDS.stepDelaySeconds, "2"],
    ]);

    const payload = parseE2eFlowForm(form);
    expect(payload.steps).toHaveLength(1);
    expect(payload.steps[0]!.specId).toBe("cy1");
    expect(payload.steps[0]!.delaySeconds).toBe(2);
  });

  it("defaults the name from the key, and keeps the env", () => {
    const form = makeForm([
      [E2E_FLOW_FORM_FIELDS.key, "checkout-flow"],
      [E2E_FLOW_FORM_FIELDS.env, "tenant_id=t1"],
      [E2E_FLOW_FORM_FIELDS.stepKind, "spec"],
      [E2E_FLOW_FORM_FIELDS.stepSpecId, "cy1"],
      [E2E_FLOW_FORM_FIELDS.stepName, ""],
    ]);

    const payload = parseE2eFlowForm(form);
    expect(payload.name).toBe("Checkout flow");
    expect(payload.env).toEqual({ tenant_id: "t1" });
  });
});

describe("flow table rows", () => {
  it("suites a flow into a row with a filterable status", () => {
    const [row] = flowRows([flow()]);

    expect(row!.name).toBe("Checkout");
    expect(row!.status).toBe("passed");
    expect(row!.hasRun).toBe(true);
    expect(row!.stepCountLabel).toBe("3");
  });

  it("marks a never-run flow so the status filter can select it", () => {
    const [row] = flowRows([flow({ lastStatus: null, lastRunAt: null })]);

    expect(row!.status).toBe("");
    expect(row!.hasRun).toBe(false);
    expect(row!.lastRunAtLabel).toBe("—");
  });

  it("carries the stage onto the flow row", () => {
    expect(flowRows([flow({ stage: "green" })])[0]!.stage).toBe("green");
  });

  it("labels a deleted flow rather than rendering a blank", () => {
    const [row] = flowRunRows([run({ flowId: null, flowKey: null, flowName: null })]);

    expect(row!.flowName).toBe("Deleted flow");
    expect(row!.flowLabel).toBe("Deleted flow");
  });

  it("carries the reason onto the run row, where a list can show it", () => {
    const [row] = flowRunRows([run()]);

    expect(row!.progress).toBe("1 of 3 steps passed · 1 skipped");
    expect(row!.reason).toContain("2. Assert total");
    expect(row!.failedStepName).toBe("Assert total");
    expect(row!.duration).toBe("12.0s");
  });

  it("carries the stage onto the flow run row", () => {
    expect(flowRunRows([run({ stage: "red" })])[0]!.stage).toBe("red");
  });
});
