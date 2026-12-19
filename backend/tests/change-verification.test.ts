import { describe, expect, it } from "bun:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

import {
  findFailingHttpCall,
  parseDiffPaths,
} from "../src/lib/change-verification";
import { createPortalMcpServer } from "../src/lib/mcp-server";
import type { SuiteStoreApi } from "../src/lib/suite-store";
import type { E2eFlowStoreApi } from "../src/lib/e2e-flow-store";
import type { RunService } from "../src/lib/run-service";
import type { E2eFlowRunService } from "../src/lib/e2e-flow-run-service";
import type { TestCycleService } from "../src/lib/test-cycle-service";
import type { TestCycle } from "../src/lib/test-cycle-model";
import type { E2eFlow, E2eFlowRun } from "../src/lib/e2e-flow-model";
import type { Run, Suite, Spec } from "../src/lib/suite-model";

const suite: Suite = {
  id: "suite_1",
  key: "demo",
  name: "Demo",
  baseUrl: "https://example.test",
  baseUrlByEnvironment: {},
  env: { BASE_URL: "https://example.test" },
  envByEnvironment: {},
  browser: null,
  specPattern: "e2e/**/*.spec.ts",
  description: null,
  metadata: {},
  specCount: 1,
  createdAt: null,
  updatedAt: null,
};

const spec: Spec = {
  id: "spec_1",
  suiteId: suite.id,
  suiteKey: suite.key,
  path: "e2e/ReserveStock.spec.ts",
  name: "ReserveStock",
  description: null,
  stage: "green",
  sizeBytes: 42,
  checksum: "abc",
  lastStatus: null,
  lastRunAt: null,
  createdAt: null,
  updatedAt: null,
  content: 'import { test } from "../qa/fixture"\ntest("works", async () => {})',
  env: {},
  envByEnvironment: {},
  metadata: {},
  versions: [],
  createdBy: null,
  updatedBy: null,
};

const flow: E2eFlow = {
  id: "flow_1",
  key: "checkout",
  name: "Checkout",
  description: null,
  stage: "green",
  stepCount: 1,
  lastStatus: null,
  lastRunAt: null,
  createdAt: null,
  updatedAt: null,
  env: {},
  envByEnvironment: {},
  metadata: {},
  steps: [
    {
      id: "step_1",
      flowId: "flow_1",
      ordinal: 0,
      kind: "spec",
      specId: spec.id,
      suiteId: suite.id,
      specName: spec.name,
      target: "demo · e2e/ReserveStock.spec.ts",
      nameOverride: "Create the order",
      delaySeconds: 0,
      label: "Create the order",
      broken: false,
      metadata: {},
      createdAt: null,
    },
  ],
  createdBy: null,
  updatedBy: null,
};

function makeRun(overrides: Partial<Run> & { id: string; status: Run["status"] }): Run {
  return {
    specId: spec.id,
    specName: spec.name,
    specPath: spec.path,
    suiteId: suite.id,
    suiteKey: suite.key,
    stage: "green",
    environment: "dev",
    expectation: "met",
    browser: "chromium",
    totalTests: 1,
    passedTests: overrides.status === "passed" ? 1 : 0,
    failedTests: overrides.status === "failed" ? 1 : 0,
    pendingTests: 0,
    durationMs: 100,
    failedTestName: overrides.status === "failed" ? "works" : null,
    triggeredBy: "agent",
    startedAt: "2026-01-01T00:00:00.000Z",
    finishedAt: "2026-01-01T00:00:01.000Z",
    createdAt: "2026-01-01T00:00:00.000Z",
    specVersion: 1,
    cycleId: "cycle_1",
    playwrightVersion: "1.50.1",
    evidenceDigest: overrides.status === "passed" ? "digest_green" : "digest_red",
    evidenceSignature: null,
    evidenceKeyId: null,
    evidenceFrozenAt: null,
    baseUrl: "https://example.test",
    env: { BASE_URL: "https://example.test" },
    exitCode: overrides.status === "passed" ? 0 : 1,
    error: null,
    output: null,
    metadata: {},
    screenshots: [],
    traces: [],
    tests: [
      {
        id: `${overrides.id}_test`,
        ordinal: 0,
        title: "works",
        fullTitle: "works",
        state: overrides.status === "passed" ? "passed" : "failed",
        durationMs: 100,
        errorMessage: overrides.status === "passed" ? null : "bad",
        errorStack: null,
        requests:
          overrides.status === "passed"
            ? [
                {
                  method: "GET",
                  url: "https://example.test/api/order",
                  status: 200,
                  durationMs: 10,
                },
              ]
            : [
                {
                  method: "POST",
                  url: "https://example.test/api/order",
                  status: 500,
                  durationMs: 10,
                },
              ],
        screenshots: [],
      },
    ],
    ...overrides,
  };
}

function makeCycle(overrides: Partial<TestCycle>): TestCycle {
  return {
    id: "cycle_1",
    specId: spec.id,
    specName: spec.name,
    specPath: spec.path,
    suiteKey: suite.key,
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
    createdBy: "agent",
    metadata: {},
    createdAt: "2026-01-01T00:00:00.000Z",
    completedAt: null,
    abandonedAt: null,
    definitionOfDone: { passed: false, checks: [] },
    ...overrides,
  };
}

type Harness = {
  calls: Record<string, unknown[]>;
  fail: string | null;
};

function createHarness(state: Harness) {
  const redRun = makeRun({ id: "run_red", status: "failed" });
  const greenRun = makeRun({ id: "run_green", status: "passed" });
  const flowRun: E2eFlowRun = {
    id: "flow_run_1",
    flowId: flow.id,
    flowKey: flow.key,
    flowName: flow.name,
    status: "passed",
    stage: "green",
    environment: "dev",
    expectation: "met",
    totalSteps: 1,
    passedSteps: 1,
    failedSteps: 0,
    skippedSteps: 0,
    durationMs: 200,
    failedStepName: null,
    error: null,
    triggeredBy: "agent",
    startedAt: "2026-01-01T00:00:00.000Z",
    finishedAt: "2026-01-01T00:00:01.000Z",
    createdAt: "2026-01-01T00:00:00.000Z",
    env: {},
    metadata: {},
    steps: [
      {
        id: "flow_step_run_1",
        ordinal: 0,
        kind: "spec",
        name: "Create the order",
        target: "demo · e2e/ReserveStock.spec.ts",
        delaySeconds: 0,
        status: "passed",
        durationMs: 100,
        error: null,
        suiteRunId: greenRun.id,
      },
    ],
  };

  const suiteStore = {
    listSpecs: async () => [spec],
    getSpec: async (id: string) => (id === spec.id ? spec : null),
    getRun: async (id: string) =>
      id === redRun.id ? redRun : id === greenRun.id ? greenRun : null,
    listSuites: async () => [suite],
    getSuite: async () => suite,
  } as unknown as SuiteStoreApi;

  const e2eFlowStore = {
    listFlows: async () => [flow],
    getFlow: async (reference: string) =>
      reference === flow.id || reference === flow.key ? flow : null,
  } as unknown as E2eFlowStoreApi;

  const suiteRuns = {
    runnerKind: "http",
    liveViewUrl: null,
    run: async () => null,
    cancel: async () => false,
  } as unknown as RunService;

  const e2eFlowRuns = {
    run: async (request: { flowId: string }) => {
      state.calls.e2eFlowRuns = [...(state.calls.e2eFlowRuns ?? []), request];
      return flowRun;
    },
    cancel: async () => false,
  } as unknown as E2eFlowRunService;

  const testCycles = {
    start: async (input: unknown) => {
      state.calls.cycleStart = [...(state.calls.cycleStart ?? []), input];
      return {
        cycle: makeCycle({ status: "red_expected", verdict: "pending" }),
        created: true,
      };
    },
    runStage: async (input: { stage: string; env?: Record<string, string> }) => {
      state.calls.cycleRunStage = [...(state.calls.cycleRunStage ?? []), input];
      if (input.stage === "red") {
        return {
          cycle: makeCycle({
            status: "green_expected",
            verdict: "pending",
            redRunId: redRun.id,
            redRun: { id: redRun.id, status: "failed", specVersion: 1 },
          }),
          run: redRun,
        };
      }
      return {
        cycle: makeCycle({
          status: "complete",
          verdict: "met",
          redRunId: redRun.id,
          greenRunId: greenRun.id,
          redRun: { id: redRun.id, status: "failed", specVersion: 1 },
          greenRun: { id: greenRun.id, status: "passed", specVersion: 1 },
          signoffRunId: greenRun.id,
          definitionOfDone: { passed: true, checks: [] },
        }),
        run: greenRun,
      };
    },
    get: async () => null,
    currentForSpec: async () => null,
    list: async () => [],
    abandon: async () => makeCycle({}),
    statusForSpec: async () => ({ current: null, latest: null, next: "Run stage red." }),
  } as unknown as TestCycleService;

  return { suiteStore, e2eFlowStore, suiteRuns, e2eFlowRuns, testCycles };
}

async function withClient(
  state: Harness,
  run: (client: Client) => Promise<void>,
) {
  const stores = createHarness(state);
  const server = createPortalMcpServer({
    ...stores,
    actor: "agent",
  });
  const client = new Client({ name: "test", version: "1" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  try {
    await run(client);
  } finally {
    await client.close();
    await server.close();
  }
}

function textOf(result: Awaited<ReturnType<Client["callTool"]>>): string {
  const content = result.content as { type: string; text?: string }[];
  return content[0]?.text ?? "";
}

function jsonOf(result: Awaited<ReturnType<Client["callTool"]>>) {
  return JSON.parse(textOf(result)) as Record<string, unknown>;
}

describe("change verification helpers", () => {
  it("extracts changed paths from a unified diff", () => {
    const paths = parseDiffPaths(
      [
        "diff --git a/e2e/ReserveStock.spec.ts b/e2e/ReserveStock.spec.ts",
        "--- a/e2e/ReserveStock.spec.ts",
        "+++ b/e2e/ReserveStock.spec.ts",
        "diff --git a/src/reserve-stock.ts b/src/reserve-stock.ts",
        "--- /dev/null",
        "+++ b/src/reserve-stock.ts",
      ].join("\n"),
    );
    expect(paths).toEqual(["e2e/ReserveStock.spec.ts", "src/reserve-stock.ts"]);
  });

  it("finds the failing HTTP call from a failed test", () => {
    const run = makeRun({ id: "run_fail", status: "failed" });
    expect(findFailingHttpCall(run)).toMatchObject({
      method: "POST",
      url: "https://example.test/api/order",
      status: 500,
    });
  });
});

describe("verify_change MCP tool", () => {
  it("resolves a diff, drives red to green and returns one envelope", async () => {
    const state: Harness = { calls: {}, fail: null };
    await withClient(state, async (client) => {
      const result = await client.callTool({
        name: "verify_change",
        arguments: {
          diff: [
            "diff --git a/e2e/ReserveStock.spec.ts b/e2e/ReserveStock.spec.ts",
            "--- a/e2e/ReserveStock.spec.ts",
            "+++ b/e2e/ReserveStock.spec.ts",
            "@@ -1 +1 @@",
            "-old",
            "+new",
          ].join("\n"),
          env: { BASE_URL: "https://example.test" },
          environment: "dev",
        },
      });
      expect(result.isError).not.toBe(true);
      const body = jsonOf(result) as {
        files: string[];
        verdict: string;
        specs: {
          specId: string;
          verdict: string;
          evidenceDigest: string;
          failingHttpCall: { url: string; status: number };
          next: string;
        }[];
        flows: { flowId: string; status: string; verdict: string }[];
        failingHttpCall: { url: string };
        next: string;
        nextAction: string;
        matched: { specIds: string[]; flowIds: string[] };
      };
      expect(body.files).toEqual(["e2e/ReserveStock.spec.ts"]);
      expect(body.matched).toEqual({
        specIds: [spec.id],
        flowIds: [flow.id],
      });
      expect(body.specs[0]?.verdict).toBe("met");
      expect(body.specs[0]?.evidenceDigest).toBe("digest_green");
      expect(body.specs[0]?.failingHttpCall).toMatchObject({
        method: "POST",
        url: "https://example.test/api/order",
        status: 500,
      });
      expect(body.specs[0]?.next).toContain("Cycle complete");
      expect(body.flows[0]?.flowId).toBe(flow.id);
      expect(body.flows[0]?.status).toBe("passed");
      expect(body.flows[0]?.verdict).toBe("met");
      expect(body.verdict).toBe("met");
      expect(body.failingHttpCall.url).toBe("https://example.test/api/order");
      expect(body.next).toBe(body.nextAction);
      expect((state.calls.cycleRunStage as { stage: string }[]).map((call) => call.stage)).toEqual([
        "red",
        "green",
      ]);
    });
  });

  it("resolves app-code diffs by token and includes the matching flow's specs", async () => {
    const state: Harness = { calls: {}, fail: null };
    await withClient(state, async (client) => {
      const result = await client.callTool({
        name: "verify_change",
        arguments: {
          diff: "diff --git a/src/checkout/Cart.tsx b/src/checkout/Cart.tsx\n--- a/src/checkout/Cart.tsx\n+++ b/src/checkout/Cart.tsx",
        },
      });
      expect(result.isError).not.toBe(true);
      const body = jsonOf(result) as {
        matched: { specIds: string[]; flowIds: string[] };
      };
      expect(body.matched.flowIds).toEqual([flow.id]);
      expect(body.matched.specIds).toEqual([spec.id]);
    });
  });

  it("returns a no-match envelope when nothing is touched", async () => {
    const state: Harness = { calls: {}, fail: null };
    await withClient(state, async (client) => {
      const result = await client.callTool({
        name: "verify_change",
        arguments: {
          files: ["docs/unrelated-note.md"],
        },
      });
      expect(result.isError).not.toBe(true);
      const body = jsonOf(result) as { verdict: string; specs: unknown[] };
      expect(body.verdict).toBe("no_match");
      expect(body.specs).toEqual([]);
      expect(state.calls.cycleRunStage).toBeUndefined();
    });
  });

  it("rejects an empty change", async () => {
    const state: Harness = { calls: {}, fail: null };
    await withClient(state, async (client) => {
      const result = await client.callTool({
        name: "verify_change",
        arguments: {},
      });
      expect(result.isError).toBe(true);
      expect(textOf(result)).toContain("commit, diff, spec or flow");
    });
  });
});
