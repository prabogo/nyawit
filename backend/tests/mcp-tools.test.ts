import { describe, expect, it } from "bun:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

import { createPortalMcpServer } from "../src/lib/mcp-server";
import type { ContractService } from "../src/lib/contract-service";
import type { Contract } from "../src/lib/contract-model";
import type { SuiteStoreApi } from "../src/lib/suite-store";
import type { E2eFlowStoreApi } from "../src/lib/e2e-flow-store";
import type { RunService } from "../src/lib/run-service";
import type { E2eFlowRunService } from "../src/lib/e2e-flow-run-service";
import type { SignoffService } from "../src/lib/signoff-service";
import type { TestCycleService } from "../src/lib/test-cycle-service";
import type { EvidenceService } from "../src/lib/evidence";
import type { TestCycle } from "../src/lib/test-cycle-model";
import type { E2eFlow, E2eFlowRun } from "../src/lib/e2e-flow-model";
import type { Signoff } from "../src/lib/signoff-model";
import type { Run, Suite, Spec } from "../src/lib/suite-model";

const suite: Suite = {
  id: "suite_1",
  key: "demo",
  name: "Demo",
  baseUrl: "https://example.test",
  baseUrlByEnvironment: {},
  env: { BASE_URL: "https://example.test" },
  envByEnvironment: { dev: { BASE_URL: "https://dev.example.test" } },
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
      delaySeconds: 1,
      label: "Create the order",
      broken: false,
      metadata: {},
      createdAt: null,
    },
  ],
  createdBy: null,
  updatedBy: null,
};

const run: Run = {
  id: "run_1",
  specId: spec.id,
  specName: spec.name,
  specPath: spec.path,
  suiteId: suite.id,
  suiteKey: suite.key,
  status: "failed",
  stage: "red",
  environment: "dev",
  expectation: "met",
  browser: "chromium",
  totalTests: 1,
  passedTests: 0,
  failedTests: 1,
  pendingTests: 0,
  durationMs: 100,
  failedTestName: "works",
  triggeredBy: "agent",
  startedAt: "2026-01-01T00:00:00.000Z",
  finishedAt: "2026-01-01T00:00:01.000Z",
  createdAt: "2026-01-01T00:00:00.000Z",
  specVersion: 1,
  cycleId: null,
  playwrightVersion: "1.50.1",
  evidenceDigest: "digest_1",
  evidenceSignature: "sig_1",
  evidenceKeyId: "key_1",
  evidenceFrozenAt: "2026-01-01T00:00:01.000Z",
  baseUrl: "https://example.test",
  env: { BASE_URL: "https://example.test" },
  exitCode: 1,
  error: null,
  output: null,
  metadata: {},
  screenshots: [],
  traces: [],
  tests: [
    {
      id: "test_1",
      ordinal: 0,
      title: "works",
      fullTitle: "works",
      state: "failed",
      durationMs: 100,
      errorMessage: "bad",
      errorStack: null,
      requests: [],
      screenshots: [],
    },
  ],
};

const flowRun: E2eFlowRun = {
  id: "flow_run_1",
  flowId: flow.id,
  flowKey: flow.key,
  flowName: flow.name,
  status: "failed",
  stage: "green",
  environment: "dev",
  expectation: "met",
  totalSteps: 1,
  passedSteps: 0,
  failedSteps: 1,
  skippedSteps: 0,
  durationMs: 200,
  failedStepName: "Create the order",
  error: "failed",
  triggeredBy: "agent",
  startedAt: "2026-01-01T00:00:00.000Z",
  finishedAt: "2026-01-01T00:00:01.000Z",
  createdAt: "2026-01-01T00:00:00.000Z",
  env: {},
  metadata: {},
  steps: [],
};

const signoff: Signoff = {
  id: "signoff_1",
  targetType: "run",
  targetId: run.id,
  decision: "approved",
  reviewerSub: "reviewer",
  reviewerName: "Reviewer",
  reviewerEmail: null,
  comment: null,
  evidenceDigest: "digest_1",
  policyResult: { passed: true, checks: [] },
  signature: "sig",
  keyId: "key_1",
  supersedesId: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  suiteId: suite.id,
  suiteKey: suite.key,
  suiteName: suite.name,
  specId: spec.id,
  specName: spec.name,
};

const cycle: TestCycle = {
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
};

type FailureName =
  | "listSuites"
  | "createSuite"
  | "replaceSuite"
  | "deleteSuite"
  | "listSpecs"
  | "createSpec"
  | "replaceSpec"
  | "deleteSpec"
  | "setSpecQuarantine"
  | "listRuns"
  | "deleteRun"
  | "listFlows"
  | "createFlow"
  | "replaceFlow"
  | "deleteFlow"
  | "cancelFlowRun"
  | "listFlowRuns"
  | "deleteFlowRun"
  | "suiteRunCancel"
  | "cycleStart"
  | "cycleRunStage"
  | "cycleAbandon"
  | "signoffList";

function createHarness() {
  let failOn: FailureName | null = null;
  let nullFlowRun = false;
  const calls: Record<string, unknown[]> = {};

  function hit(name: FailureName) {
    if (failOn === name) {
      failOn = null;
      throw new Error(`boom:${name}`);
    }
  }

  function record(name: string, value: unknown) {
    calls[name] = [...(calls[name] ?? []), value];
  }

  const suiteStore = {
    listSuites: async (filters: unknown) => {
      hit("listSuites");
      record("listSuites", filters);
      return [suite];
    },
    getSuite: async (reference: string) =>
      reference === suite.id || reference === suite.key ? suite : null,
    createSuite: async (input: unknown, actor: string) => {
      hit("createSuite");
      record("createSuite", { input, actor });
      return { ...suite, ...(input as object), id: "suite_new" };
    },
    replaceSuite: async (id: string, input: unknown, actor: string) => {
      hit("replaceSuite");
      record("replaceSuite", { id, input, actor });
      return { ...suite, ...(input as object), id };
    },
    deleteSuite: async (id: string) => {
      hit("deleteSuite");
      record("deleteSuite", id);
      return true;
    },
    listSpecs: async (filters: unknown) => {
      hit("listSpecs");
      record("listSpecs", filters);
      return [spec];
    },
    getSpec: async (id: string) => (id === spec.id ? spec : null),
    createSpec: async (input: unknown, actor: string) => {
      hit("createSpec");
      record("createSpec", { input, actor });
      return { ...spec, ...(input as object), id: "spec_new" };
    },
    replaceSpec: async (id: string, input: unknown, actor: string) => {
      hit("replaceSpec");
      record("replaceSpec", { id, input, actor });
      return { ...spec, ...(input as object), id };
    },
    deleteSpec: async (id: string) => {
      hit("deleteSpec");
      record("deleteSpec", id);
      return id === spec.id;
    },
    syncSpecAssets: async (id: string, assets: string[]) => {
      record("syncSpecAssets", { id, assets });
      return undefined;
    },
    setSpecQuarantine: async (id: string, input: unknown, actor: string) => {
      hit("setSpecQuarantine");
      record("setSpecQuarantine", { id, input, actor });
      return true;
    },
    listRuns: async (filters: unknown) => {
      hit("listRuns");
      record("listRuns", filters);
      return [run, { ...run, id: "run_cancelled", status: "cancelled" }];
    },
    getRun: async (id: string) =>
      id === run.id
        ? run
        : id === "run_no_spec"
          ? { ...run, id, specId: null }
          : id === "run_missing_spec"
            ? { ...run, id, specId: "missing" }
            : null,
    deleteRun: async (id: string) => {
      hit("deleteRun");
      record("deleteRun", id);
      return id === run.id;
    },
  } as unknown as SuiteStoreApi;

  const e2eFlowStore = {
    listFlows: async (filters: unknown) => {
      hit("listFlows");
      record("listFlows", filters);
      return [flow];
    },
    getFlow: async (reference: string) =>
      reference === flow.id || reference === flow.key ? flow : null,
    createFlow: async (input: unknown, actor: string) => {
      hit("createFlow");
      record("createFlow", { input, actor });
      return { ...flow, ...(input as object), id: "flow_new" };
    },
    replaceFlow: async (id: string, input: unknown, actor: string) => {
      hit("replaceFlow");
      record("replaceFlow", { id, input, actor });
      return { ...flow, ...(input as object), id };
    },
    deleteFlow: async (id: string) => {
      hit("deleteFlow");
      record("deleteFlow", id);
      return true;
    },
    listRuns: async (filters: unknown) => {
      hit("listFlowRuns");
      record("listFlowRuns", filters);
      return [flowRun];
    },
    getRun: async (id: string) => (id === flowRun.id ? flowRun : null),
    deleteRun: async (id: string) => {
      hit("deleteFlowRun");
      record("deleteFlowRun", id);
      return id === flowRun.id;
    },
  } as unknown as E2eFlowStoreApi;

  const suiteRuns = {
    runnerKind: "http",
    liveViewUrl: "http://live.example",
    run: async (request: { specId: string }) =>
      request.specId === "missing" ? null : run,
    cancel: async (specId: string) => {
      hit("suiteRunCancel");
      record("suiteRunCancel", specId);
      return true;
    },
  } as unknown as RunService;

  const e2eFlowRuns = {
    run: async (request: { flowId: string }) =>
      nullFlowRun || request.flowId === "missing" ? null : flowRun,
    cancel: async (flowId: string) => {
      hit("cancelFlowRun");
      record("cancelFlowRun", flowId);
      return true;
    },
  } as unknown as E2eFlowRunService;

  const signoffs = {
    list: async (filters: unknown) => {
      hit("signoffList");
      record("signoffList", filters);
      return [signoff];
    },
    get: async (id: string) => (id === signoff.id ? signoff : null),
    verify: () => true,
  } as unknown as SignoffService;

  const evidence = {
    enabled: true,
    keyId: "key_1",
    algorithm: "ed25519",
    signDigest: () => null,
    verifyDigest: () => true,
    publicKeyPem: () => null,
  } satisfies EvidenceService;

  const testCycles = {
    start: async (input: unknown) => {
      hit("cycleStart");
      record("cycleStart", input);
      return { cycle, created: true };
    },
    runStage: async (input: unknown) => {
      hit("cycleRunStage");
      record("cycleRunStage", input);
      return { cycle, run };
    },
    get: async (id: string) => (id === cycle.id ? cycle : null),
    currentForSpec: async () => cycle,
    list: async (filters: unknown) => {
      record("cycleList", filters);
      return [cycle];
    },
    abandon: async (id: string) => {
      hit("cycleAbandon");
      record("cycleAbandon", id);
      return cycle;
    },
    statusForSpec: async () => ({
      current: cycle,
      latest: cycle,
      next: "Run stage red.",
    }),
  } as unknown as TestCycleService;

  return {
    suiteStore,
    e2eFlowStore,
    suiteRuns,
    e2eFlowRuns,
    signoffs,
    evidence,
    testCycles,
    calls,
    fail(name: FailureName) {
      failOn = name;
    },
    nullFlowRun() {
      nullFlowRun = true;
    },
  };
}

type Harness = ReturnType<typeof createHarness>;

async function withClient(
  extra: Partial<Parameters<typeof createPortalMcpServer>[0]> = {},
  run: (client: Client, harness: Harness) => Promise<void>,
) {
  const harness = createHarness();
  const server = createPortalMcpServer({
    suiteStore: harness.suiteStore,
    e2eFlowStore: harness.e2eFlowStore,
    suiteRuns: harness.suiteRuns,
    e2eFlowRuns: harness.e2eFlowRuns,
    signoffs: harness.signoffs,
    evidence: harness.evidence,
    testCycles: harness.testCycles,
    actor: "agent",
    ...extra,
  });
  const client = new Client({ name: "test", version: "1" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  try {
    await run(client, harness);
  } finally {
    await client.close();
    await server.close();
  }
}

async function call(client: Client, name: string, args: Record<string, unknown> = {}) {
  return client.callTool({ name, arguments: args });
}

function textOf(result: Awaited<ReturnType<Client["callTool"]>>): string {
  const content = result.content as { type: string; text?: string }[];
  return content[0]?.text ?? "";
}

function jsonOf(result: Awaited<ReturnType<Client["callTool"]>>) {
  return JSON.parse(textOf(result)) as Record<string, unknown>;
}

describe("MCP suite tools", () => {
  it("lists, creates and updates suites", async () => {
    await withClient({}, async (client, harness) => {
      const listed = await call(client, "list_suites", { search: "dem" });
      expect(textOf(listed)).toContain('"key": "demo"');
      expect(harness.calls.listSuites?.[0]).toEqual({ search: "dem" });

      const created = await call(client, "create_suite", {
        key: "new-suite",
        name: "New suite",
        env: { BASE_URL: "https://x" },
      });
      expect(textOf(created)).toContain('"id": "suite_new"');

      const invalid = await call(client, "create_suite", { key: "", name: "Bad" });
      expect(invalid.isError).toBe(true);

      const updated = await call(client, "update_suite", {
        suite: "demo",
        name: "Renamed",
      });
      expect(textOf(updated)).toContain("Renamed");

      const missingUpdate = await call(client, "update_suite", { suite: "missing" });
      expect(missingUpdate.isError).toBe(true);

      harness.fail("listSuites");
      const failed = await call(client, "list_suites", {});
      expect(failed.isError).toBe(true);
    });
  });

  it("handles suite create and update store failures", async () => {
    await withClient({}, async (client, harness) => {
      harness.fail("replaceSuite");
      const updated = await call(client, "update_suite", { suite: "demo" });
      expect(updated.isError).toBe(true);

      harness.fail("createSuite");
      const created = await call(client, "create_suite", { key: "x", name: "X" });
      expect(created.isError).toBe(true);
    });
  });
});

describe("MCP spec tools", () => {
  it("lists, reads, creates and updates specs", async () => {
    await withClient({}, async (client, harness) => {
      const listed = await call(client, "list_specs", {
        suite: "demo",
        search: "reserve",
        status: "passed",
        quarantined: false,
        window: 10,
      });
      expect(textOf(listed)).toContain('"name": "ReserveStock"');
      expect(harness.calls.listSpecs?.[0]).toEqual({
        suiteId: suite.id,
        search: "reserve",
        status: "passed",
        quarantined: false,
        flakeWindow: 10,
      });

      const allSpecs = await call(client, "list_specs", {});
      expect(textOf(allSpecs)).toContain("ReserveStock");

      const fetched = await call(client, "get_spec", { spec: spec.id });
      expect(jsonOf(fetched).testCycle).toBeObject();

      const created = await call(client, "create_spec", {
        suite: "demo",
        path: "e2e/NewSpec.spec.ts",
        content: spec.content,
        env: { KEY: "value" },
      });
      expect(textOf(created)).toContain('"id": "spec_new"');

      const invalidCreate = await call(client, "create_spec", {
        suite: "demo",
        path: "../escape.spec.ts",
        content: "x",
      });
      expect(invalidCreate.isError).toBe(true);

      const updated = await call(client, "update_spec", {
        spec: spec.id,
        suite: "demo",
        name: "Updated",
        quarantined: true,
        reason: "flaky",
      });
      expect(textOf(updated)).toContain("ReserveStock");
      expect(harness.calls.setSpecQuarantine?.[0]).toMatchObject({
        id: spec.id,
        input: { quarantined: true, reason: "flaky" },
      });

      const plainUpdate = await call(client, "update_spec", {
        spec: spec.id,
        description: "notes",
      });
      expect(textOf(plainUpdate)).toContain("ReserveStock");

      const missingUpdate = await call(client, "update_spec", { spec: "missing" });
      expect(missingUpdate.isError).toBe(true);

      const missingGet = await call(client, "get_spec", { spec: "missing" });
      expect(missingGet.isError).toBe(true);

      harness.fail("listSpecs");
      expect((await call(client, "list_specs", {})).isError).toBe(true);

      harness.fail("createSpec");
      expect(
        (
          await call(client, "create_spec", {
            suite: "demo",
            path: "e2e/Another.spec.ts",
            content: spec.content,
          })
        ).isError,
      ).toBe(true);

      harness.fail("replaceSpec");
      expect((await call(client, "update_spec", { spec: spec.id })).isError).toBe(true);
    });
  });

  it("records scenarios, validates env refs and links assets", async () => {
    await withClient({}, async (client, harness) => {
      const result = await call(client, "create_scenario", {
        suite: "demo",
        name: "Upload receipt",
        steps: [
          { action: "goto", value: "$BASE_URL/orders" },
          { action: "uploadFile", target: "receipt", assetId: "asset_1" },
          { action: "expectText", target: "Receipt", present: true },
        ],
      });
      expect(result.isError).not.toBe(true);
      expect(harness.calls.syncSpecAssets?.[0]).toEqual({
        id: "spec_new",
        assets: ["asset_1"],
      });

      const missingEnv = await call(client, "create_scenario", {
        suite: "demo",
        name: "Missing env",
        steps: [{ action: "goto", value: "$MISSING_ENV/path" }],
      });
      expect(missingEnv.isError).toBe(true);
      expect(textOf(missingEnv)).toContain("$MISSING_ENV");

      const missingSuite = await call(client, "create_scenario", {
        suite: "missing",
        name: "No suite",
        steps: [{ action: "goto", value: "/" }],
      });
      expect(missingSuite.isError).toBe(true);
    });
  });
});

describe("MCP flow tools", () => {
  it("lists, reads, creates and updates flows", async () => {
    await withClient({}, async (client, harness) => {
      const listed = await call(client, "list_flows", { search: "check" });
      expect(textOf(listed)).toContain('"key": "checkout"');
      expect(harness.calls.listFlows?.[0]).toEqual({ search: "check" });

      const fetched = await call(client, "get_flow", { flow: "checkout" });
      expect(jsonOf(fetched).key).toBe("checkout");

      const missingGet = await call(client, "get_flow", { flow: "missing" });
      expect(missingGet.isError).toBe(true);

      const created = await call(client, "create_flow", {
        key: "new-flow",
        name: "New flow",
        steps: [
          {
            specId: spec.id,
            nameOverride: "Run it",
            delaySeconds: 2,
            metadata: { key: "value" },
          },
        ],
      });
      expect(textOf(created)).toContain('"id": "flow_new"');

      const badStep = await call(client, "create_flow", {
        key: "broken-flow",
        name: "Broken",
        steps: [{ specId: "missing" }],
      });
      expect(badStep.isError).toBe(true);
      expect(textOf(badStep)).toContain("steps.0.specId");

      const updated = await call(client, "update_flow", {
        flow: "checkout",
        name: "Renamed flow",
        steps: [{ specId: spec.id, delaySeconds: 0 }],
      });
      expect(textOf(updated)).toContain("Renamed flow");

      const updatedWithoutSteps = await call(client, "update_flow", {
        flow: "checkout",
        description: "keep steps",
      });
      expect(textOf(updatedWithoutSteps)).toContain("Checkout");

      const missingUpdate = await call(client, "update_flow", { flow: "missing" });
      expect(missingUpdate.isError).toBe(true);

      harness.fail("listFlows");
      expect((await call(client, "list_flows", {})).isError).toBe(true);

      harness.fail("createFlow");
      expect(
        (
          await call(client, "create_flow", {
            key: "fail-flow",
            name: "Fail",
            steps: [{ specId: spec.id }],
          })
        ).isError,
      ).toBe(true);

      harness.fail("replaceFlow");
      expect((await call(client, "update_flow", { flow: "checkout" })).isError).toBe(true);
    });
  });
});

describe("MCP run tools", () => {
  it("runs a spec and reads its run and evidence", async () => {
    await withClient({}, async (client) => {
      const runResult = await call(client, "run_spec", {
        spec: spec.id,
        environment: "dev",
        browser: "chromium",
        baseUrl: "https://example.test",
        env: { KEY: "value" },
      });
      expect(textOf(runResult)).toContain('"id": "run_1"');

      const failedRun = await call(client, "run_spec", { spec: "missing" });
      expect(failedRun.isError).toBe(true);
      expect(textOf(failedRun)).toContain("No spec with id missing");

      const got = await call(client, "get_run", { run: run.id });
      expect(textOf(got)).toContain('"id": "run_1"');

      const getMissing = await call(client, "get_run", { run: "missing" });
      expect(getMissing.isError).toBe(true);

      const evidence = await call(client, "get_run_evidence", { run: run.id });
      expect(jsonOf(evidence).verified).toBe(true);
      expect(jsonOf(evidence).signed).toBe(true);

      const evidenceMissing = await call(client, "get_run_evidence", { run: "missing" });
      expect(evidenceMissing.isError).toBe(true);
    });
  });

  it("runs a flow and reports missing or unavailable flow runs", async () => {
    await withClient({}, async (client, harness) => {
      const runResult = await call(client, "run_flow", {
        flow: "checkout",
        environment: "dev",
        env: { KEY: "value" },
      });
      expect(textOf(runResult)).toContain('"id": "flow_run_1"');

      const missingFlow = await call(client, "run_flow", { flow: "missing" });
      expect(missingFlow.isError).toBe(true);

      harness.nullFlowRun();
      const unavailable = await call(client, "run_flow", { flow: "checkout" });
      expect(unavailable.isError).toBe(true);
      expect(textOf(unavailable)).toContain("No E2E flow with id");
    });
  });
});

describe("MCP verify_change tool", () => {
  it("drives red and green for explicit specs", async () => {
    await withClient({}, async (client, harness) => {
      const result = await call(client, "verify_change", {
        specs: [spec.id],
        environment: "dev",
        env: { KEY: "value" },
        baseUrl: "https://example.test",
      });
      expect(result.isError).not.toBe(true);
      expect(harness.calls.cycleStart?.[0]).toMatchObject({
        specId: spec.id,
        createdBy: "agent",
      });
      expect(
        (harness.calls.cycleRunStage as { stage: string }[]).map((entry) => entry.stage),
      ).toEqual(["red", "green"]);
      const body = jsonOf(result);
      expect(body.next).toBeString();
      expect(body.definitionOfDone).toBeObject();
    });
  });

  it("requires test cycles to be configured", async () => {
    await withClient({ testCycles: undefined }, async (client) => {
      const result = await call(client, "verify_change", { specs: [spec.id] });
      expect(result.isError).toBe(true);
      expect(textOf(result)).toContain("Test cycles are not configured");
    });
  });
});

describe("MCP contract tools", () => {
  it("returns rejection notes and carries them to the next contract", async () => {
    const rejection = {
      id: "signoff_rejected",
      decision: "rejected" as const,
      comment: "Add the error state before uploading again.",
      reviewerSub: "human-1",
      reviewerName: "Reviewer",
      createdAt: "2026-01-01T00:05:00.000Z",
    };
    const rejected = {
      id: "contract_rejected",
      kind: "api-schema",
      subject: "op:POST /checkout",
      status: "rejected",
      latestSignoff: rejection,
      previousRejection: null,
    } as unknown as Contract;
    const created = {
      id: "contract_next",
      kind: "api-schema",
      subject: "op:POST /checkout",
      status: "draft",
      supersedesId: rejected.id,
      latestSignoff: null,
      previousRejection: rejection,
    } as unknown as Contract;
    const contracts = {
      create: async () => [created],
      get: async (id: string) => {
        if (id === rejected.id) return rejected;
        if (id === created.id) return created;
        return null;
      },
      list: async () => [rejected],
    } as unknown as ContractService;

    await withClient({ contracts }, async (client) => {
      const got = await call(client, "get_contract", { contract: rejected.id });
      expect(jsonOf(got).latestSignoff).toEqual(rejection);

      const listed = await call(client, "list_contracts", { status: "rejected" });
      expect(textOf(listed)).toContain("Add the error state before uploading again.");

      const next = await call(client, "create_contract", {
        kind: "api-schema",
        subject: "op:POST /checkout",
        artifact: { operation: "POST /checkout", responses: { "200": { type: "object" } } },
      });
      expect(jsonOf(next).supersedesId).toBe(rejected.id);
      expect(jsonOf(next).previousRejection).toEqual(rejection);
    });
  });
});

describe("MCP lean surface", () => {
  it("does not advertise removed admin or destructive tools", async () => {
    await withClient({}, async (client) => {
      const { tools } = await client.listTools();
      const names = tools.map((tool) => tool.name);
      expect(names.sort()).toEqual(
        [
          "create_contract",
          "create_scenario",
          "create_flow",
          "create_spec",
          "create_suite",
          "get_contract",
          "get_contract_diff",
          "get_flow",
          "get_run",
          "get_run_evidence",
          "get_spec",
          "list_contracts",
          "list_flows",
          "list_specs",
          "list_suites",
          "request_contract_review",
          "run_flow",
          "run_spec",
          "update_flow",
          "update_spec",
          "update_suite",
          "verify_change",
        ].sort(),
      );
    });
  });
});
