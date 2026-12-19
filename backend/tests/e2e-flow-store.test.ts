import { afterAll, beforeAll, describe, expect, it } from "bun:test";

import { createDatabase, migrate, type Database } from "../src/db/client";
import { createSuiteStore } from "../src/lib/suite-store";
import { createE2eFlowStore } from "../src/lib/e2e-flow-store";
import type { E2eFlowInput } from "../src/lib/e2e-flow-model";


const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DATABASE_URL)("e2e flow store (real PostgreSQL)", () => {
  let db: Database;
  let flows: ReturnType<typeof createE2eFlowStore>;
  let specId = "";
  let suiteId = "";

  beforeAll(async () => {
    db = createDatabase({
      url: TEST_DATABASE_URL!,
      maxConnections: 4,
      connectionTimeoutSeconds: 10,
    });
    await migrate(db);

    flows = createE2eFlowStore(db);

    const suffix = crypto.randomUUID().slice(0, 8);
    const suiteStore = createSuiteStore(db);
    const suite = await suiteStore.createSuite(
      {
        key: `flowtest-${suffix}`,
        name: `Flow test ${suffix}`,
        baseUrl: "https://example.test",
        env: {},
        browser: null,
        specPattern: "e2e/**/*.spec.ts",
        description: null,
        metadata: {},
      },
      null,
    );
    suiteId = suite.id;

    const createdSpec = await suiteStore.createSpec(
      {
        suiteId: suite.id,
        path: `e2e/flow-${suffix}.spec.ts`,
        name: `Flow spec ${suffix}`,
        description: null,
        content: 'describe("x", () => { it("y", () => {}) })',
        env: {},
        metadata: {},
      },
      null,
    );
    specId = createdSpec.id;
  });

  afterAll(async () => {
    if (suiteId) {
      await createSuiteStore(db).deleteSuite(suiteId);
    }
    await db.close({ timeout: 5 });
  });

  function flowInput(overrides: Partial<E2eFlowInput> = {}): E2eFlowInput {
    return {
      key: `checkout-${crypto.randomUUID().slice(0, 8)}`,
      name: "Checkout",
      description: null,
      env: { tenant_id: "t1" },
      metadata: {},
      steps: [
        {
          kind: "spec",
          specId,
          nameOverride: "Create the order",
          delaySeconds: 0,
          metadata: {},
        },
        {
          kind: "spec",
          specId,
          nameOverride: "Assert the order",
          delaySeconds: 3,
          metadata: {},
        },
      ],
      ...overrides,
    };
  }

  it("creates a flow with its ordered steps", async () => {
    const flow = await flows.createFlow(flowInput(), "user-1");

    expect(flow.steps).toHaveLength(2);
    expect(flow.steps.map((step) => step.ordinal)).toEqual([0, 1]);
    expect(flow.steps.map((step) => step.delaySeconds)).toEqual([0, 3]);
    expect(flow.steps[0]!.kind).toBe("spec");
    expect(flow.steps[0]!.suiteId).toBe(suiteId);
    expect(flow.steps[0]!.label).toBe("Create the order");
    expect(flow.steps[0]!.target).toContain("e2e/flow-");
    expect(flow.steps[0]!.broken).toBe(false);
    expect(flow.stage).toBe("green");

    await flows.deleteFlow(flow.id);
  });

  it("stores the stage and snapshots it on a flow run", async () => {
    const flow = await flows.createFlow(flowInput({ stage: "red" }), null);
    expect(flow.stage).toBe("red");

    const target = await flows.getRunTarget(flow.id);
    expect(target?.flowStage).toBe("red");

    const run = await flows.recordRun({
      target: target!,
      triggeredBy: null,
      startedAt: new Date().toISOString(),
      finishedAt: new Date().toISOString(),
      result: {
        status: "failed",
        env: {},
        durationMs: 1,
        failedStepName: "Create the order",
        error: null,
        metadata: {},
        steps: [
          {
            ordinal: 0,
            kind: "spec",
            name: "Create the order",
            target: null,
            delaySeconds: 0,
            status: "failed",
            durationMs: 1,
            error: null,
            suiteRunId: null,
          },
        ],
      },
    });

    expect(run.stage).toBe("red");
    expect(run.expectation).toBe("met");

    await flows.deleteRun(run.id);
    await flows.deleteFlow(flow.id);
  });

  it("reads a flow by key as well as by id", async () => {
    const input = flowInput();
    const flow = await flows.createFlow(input, null);

    expect((await flows.getFlow(flow.id))?.id).toBe(flow.id);
    expect((await flows.getFlow(input.key))?.id).toBe(flow.id);

    await flows.deleteFlow(flow.id);
  });

  it("keeps the step order when a flow is reordered", async () => {
    const flow = await flows.createFlow(flowInput(), null);

    const reordered = await flows.replaceFlow(
      flow.id,
      flowInput({
        key: flow.key,
        steps: [
          {
            kind: "spec",
            specId,
            nameOverride: "Assert first",
            delaySeconds: 1,
            metadata: {},
          },
          {
            kind: "spec",
            specId,
            nameOverride: "Create last",
            delaySeconds: 5,
            metadata: {},
          },
        ],
      }),
      null,
    );

    expect(reordered?.steps.map((step) => step.ordinal)).toEqual([0, 1]);
    expect(reordered?.steps[0]!.label).toBe("Assert first");
    expect(reordered?.steps.map((step) => step.delaySeconds)).toEqual([1, 5]);

    await flows.deleteFlow(flow.id);
  });

  it("marks a step broken when its spec is deleted, rather than dropping it", async () => {
    const suiteStore = createSuiteStore(db);
    const suffix = crypto.randomUUID().slice(0, 8);

    const spec = await suiteStore.createSpec(
      {
        suiteId,
        path: `e2e/gone-${suffix}.spec.ts`,
        name: `Gone spec ${suffix}`,
        description: null,
        content: 'describe("x", () => { it("y", () => {}) })',
        env: {},
        metadata: {},
      },
      null,
    );

    const flow = await flows.createFlow(
      flowInput({
        steps: [
          {
            kind: "spec",
            specId: spec.id,
            nameOverride: "Gone step",
            delaySeconds: 0,
            metadata: {},
          },
        ],
      }),
      null,
    );

    expect(flow.steps[0]!.broken).toBe(false);

    await suiteStore.deleteSpec(spec.id);

    const after = await flows.getFlow(flow.id);
    expect(after?.steps).toHaveLength(1);
    expect(after?.steps[0]!.broken).toBe(true);
    expect(after?.steps[0]!.specId).toBeNull();
    expect(after?.steps[0]!.label).toBe("Gone step");

    await flows.deleteFlow(flow.id);
  });

  it("keeps a run readable after its flow is deleted", async () => {
    const flow = await flows.createFlow(flowInput(), "user-1");

    const target = await flows.getRunTarget(flow.id);
    expect(target).not.toBeNull();

    const run = await flows.recordRun({
      target: target!,
      triggeredBy: "user-1",
      startedAt: new Date().toISOString(),
      finishedAt: new Date().toISOString(),
      result: {
        status: "failed",
        env: { tenant_id: "t1" },
        durationMs: 1200,
        failedStepName: "Create the order",
        error: "1. Create the order (Spec) failed: a test failed",
        metadata: {},
        steps: [
          {
            ordinal: 0,
            kind: "spec",
            name: "Create the order",
            target: "demo · e2e/x.spec.ts",
            delaySeconds: 0,
            status: "failed",
            durationMs: 1200,
            error: "a test failed",
            suiteRunId: null,
          },
          {
            ordinal: 1,
            kind: "spec",
            name: "Assert the order",
            target: "demo · e2e/x.spec.ts",
            delaySeconds: 3,
            status: "skipped",
            durationMs: null,
            error: "Not run: step 1 (Create the order) stopped the flow.",
            suiteRunId: null,
          },
        ],
      },
    });

    expect(run.status).toBe("failed");
    expect(run.passedSteps).toBe(0);
    expect(run.failedSteps).toBe(1);
    expect(run.skippedSteps).toBe(1);
    expect(run.steps.map((step) => step.status)).toEqual(["failed", "skipped"]);

    await flows.deleteFlow(flow.id);

    const after = await flows.getRun(run.id);
    expect(after).not.toBeNull();
    expect(after?.flowId).toBeNull();
    expect(after?.flowName).toBe("Checkout");
    expect(after?.error).toContain("1. Create the order");

    await flows.deleteRun(run.id);
  });

  it("filters runs by flow and folds them into a summary", async () => {
    const flow = await flows.createFlow(flowInput(), null);
    const target = (await flows.getRunTarget(flow.id))!;

    for (const status of ["passed", "failed"] as const) {
      await flows.recordRun({
        target,
        triggeredBy: null,
        startedAt: new Date().toISOString(),
        finishedAt: new Date().toISOString(),
        result: {
          status,
          env: {},
          durationMs: 10,
          failedStepName: null,
          error: null,
          metadata: {},
          steps: [
            {
              ordinal: 0,
              kind: "spec",
              name: "Only step",
              target: null,
              delaySeconds: 0,
              status,
              durationMs: 10,
              error: null,
              suiteRunId: null,
            },
          ],
        },
      });
    }

    const runs = await flows.listRuns({ flowId: flow.id });
    expect(runs).toHaveLength(2);
    expect(runs[0]!.status).toBe("failed");

    const summaries = await flows.runSummaries([flow.id]);
    const summary = summaries.get(flow.id)!;
    expect(summary.total).toBe(2);
    expect(summary.passed).toBe(1);
    expect(summary.failed).toBe(1);

    for (const run of runs) {
      await flows.deleteRun(run.id);
    }
    await flows.deleteFlow(flow.id);
  });
});
