import { describe, expect, it } from "bun:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

import { createPortalMcpServer } from "../src/lib/mcp-server";
import type { SuiteStoreApi } from "../src/lib/suite-store";
import type { E2eFlowStoreApi } from "../src/lib/e2e-flow-store";
import type { RunService } from "../src/lib/run-service";
import type { E2eFlowRunService } from "../src/lib/e2e-flow-run-service";
import type { TestCycleService } from "../src/lib/test-cycle-service";
import type { TestCycle } from "../src/lib/test-cycle-model";
import type { Suite, Spec } from "../src/lib/suite-model";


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

const spec = {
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
  content: 'import { test } from "../qa/fixture"\ntest("x", async () => {})',
  env: {},
  envByEnvironment: {},
  metadata: {},
  versions: [],
  createdBy: null,
  updatedBy: null,
} satisfies Spec;

function fakeStores() {
  const createdSpecs: { suiteId: string; path: string; content: string }[] = [];
  const ranSpecs: string[] = [];

  const suiteStore = {
    listSuites: async () => [suite],
    getSuite: async (reference: string) => (reference === suite.id || reference === suite.key ? suite : null),
    getSpec: async (id: string) => (id === spec.id ? spec : null),
    listSpecs: async () => [spec],
    createSpec: async (input: { suiteId: string; path: string; content: string }) => {
      createdSpecs.push(input);
      return spec;
    },
    replaceSpec: async () => spec,
    deleteSpec: async (id: string) => id === spec.id,
    listRuns: async () => [],
    getRun: async () => null,
    deleteRun: async () => true,
  } as unknown as SuiteStoreApi;

  const e2eFlowStore = {
    listFlows: async () => [],
    getFlow: async () => null,
    createFlow: async () => null,
    replaceFlow: async () => null,
    deleteFlow: async () => true,
    listRuns: async () => [],
    getRun: async () => null,
    deleteRun: async () => true,
  } as unknown as E2eFlowStoreApi;

  const suiteRuns = {
    runnerKind: "http",
    liveViewUrl: null,
    running: () => false,
    run: async (request: { specId: string; triggeredBy: string | null }) => {
      ranSpecs.push(request.specId);
      return { id: "run_1", specId: request.specId, status: "passed", triggeredBy: request.triggeredBy };
    },
  } as unknown as RunService;

  const e2eFlowRuns = {
    running: () => false,
    progress: () => null,
    run: async () => null,
  } as unknown as E2eFlowRunService;

  return { suiteStore, e2eFlowStore, suiteRuns, e2eFlowRuns, createdSpecs, ranSpecs };
}

function fakeTestCycles() {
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

  const started: string[] = [];
  const ran: { cycleId: string; stage: string }[] = [];

  const service = {
    start: async (input: { specId: string }) => {
      started.push(input.specId);
      return { cycle, created: true };
    },
    runStage: async (input: { cycleId: string; stage: string }) => {
      ran.push({ cycleId: input.cycleId, stage: input.stage });
      return { cycle, run: { id: "run_1", status: "failed", specVersion: 1 } };
    },
    get: async (id: string) => (id === cycle.id ? cycle : null),
    currentForSpec: async () => cycle,
    list: async () => [cycle],
    abandon: async () => cycle,
    statusForSpec: async () => ({
      current: cycle,
      latest: cycle,
      next: "Run stage red.",
    }),
  } as unknown as TestCycleService;

  return { service, started, ran, cycle };
}

async function connect(  stores: ReturnType<typeof fakeStores>,
  extra: Partial<Parameters<typeof createPortalMcpServer>[0]> = {},
) {
  const server = createPortalMcpServer({ ...stores, actor: "agent", ...extra });
  const client = new Client({ name: "test", version: "1" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  return { server, client };
}

function textOf(result: Awaited<ReturnType<Client["callTool"]>>): string {
  const content = result.content as { type: string; text?: string }[];
  return content[0]?.text ?? "";
}

describe("portal MCP tools", () => {
  it("advertises the management and run tools", async () => {
    const stores = fakeStores();
    const { server, client } = await connect(stores);

    const { tools } = await client.listTools();
    const names = tools.map((tool) => tool.name);

    expect(names).toContain("list_suites");
    expect(names).toContain("create_spec");
    expect(names).toContain("create_scenario");
    expect(names).toContain("update_flow");
    expect(names).toContain("run_spec");
    expect(names).toContain("run_flow");
    expect(names).toContain("verify_change");
    expect(names).toHaveLength(22);
    expect(names).not.toContain("delete_spec");
    expect(names).not.toContain("start_test_cycle");
    expect(names).not.toContain("list_signoffs");
    expect(names).toContain("create_contract");
    expect(names).not.toContain("approve_contract");

    await client.close();
    await server.close();
  });

  it("drives a cycle through verify_change", async () => {
    const stores = fakeStores();
    const testCycles = fakeTestCycles();
    const { server, client } = await connect(stores, {
      testCycles: testCycles.service,
    });

    const result = await client.callTool({
      name: "verify_change",
      arguments: { specs: [spec.id] },
    });
    expect(result.isError).not.toBe(true);
    expect(testCycles.started).toEqual([spec.id]);
    expect(testCycles.ran.map((entry) => entry.stage)).toEqual(["red", "green"]);
    expect(textOf(result)).toContain('"next"');
    expect(textOf(result)).toContain('"definitionOfDone"');

    const specResult = await client.callTool({
      name: "get_spec",
      arguments: { spec: spec.id },
    });
    expect(textOf(specResult)).toContain('"testCycle"');

    await client.close();
    await server.close();
  });

  it("does not expose sign-off tools", async () => {
    const stores = fakeStores();
    const { server, client } = await connect(stores);

    const { tools } = await client.listTools();
    const names = tools.map((tool) => tool.name);

    expect(names).not.toContain("list_signoffs");
    expect(names).not.toContain("get_signoff");
    expect(names).not.toContain("sign_off_run");

    await client.close();
    await server.close();
  });

  it("lists suites from the store", async () => {
    const stores = fakeStores();
    const { server, client } = await connect(stores);

    const result = await client.callTool({ name: "list_suites", arguments: {} });
    expect(textOf(result)).toContain('"key": "demo"');

    await client.close();
    await server.close();
  });

  it("resolves a suite key before creating a spec", async () => {
    const stores = fakeStores();
    const { server, client } = await connect(stores);

    const result = await client.callTool({
      name: "create_spec",
      arguments: {
        suite: "demo",
        path: "e2e/NewSpec.spec.ts",
        content: 'import { test } from "../qa/fixture"\ntest("works", async () => {})',
      },
    });

    expect(result.isError).not.toBe(true);
    expect(stores.createdSpecs[0]?.suiteId).toBe(suite.id);
    expect(stores.createdSpecs[0]?.path).toBe("e2e/NewSpec.spec.ts");

    await client.close();
    await server.close();
  });

  it("records a scenario and generates Playwright source", async () => {
    const stores = fakeStores();
    const { server, client } = await connect(stores);

    const result = await client.callTool({
      name: "create_scenario",
      arguments: {
        suite: "demo",
        name: "Checkout flow",
        steps: [
          { action: "goto", value: "/" },
          { action: "click", strategy: "testid", target: "buy" },
          { action: "expectUrl", value: "/checkout", present: true },
        ],
      },
    });

    expect(result.isError).not.toBe(true);
    expect(stores.createdSpecs[0]?.path).toBe("e2e/CheckoutFlow.spec.ts");
    expect(stores.createdSpecs[0]?.content).toContain('await qa.click({ strategy: "testid", target: "buy" });');
    expect(stores.createdSpecs[0]?.content).toContain('test.describe("CheckoutFlow"');

    await client.close();
    await server.close();
  });

  it("runs a spec with the token's identity", async () => {
    const stores = fakeStores();
    const { server, client } = await connect(stores);

    const result = await client.callTool({
      name: "run_spec",
      arguments: { spec: spec.id },
    });

    expect(result.isError).not.toBe(true);
    expect(stores.ranSpecs).toEqual([spec.id]);
    expect(textOf(result)).toContain('"triggeredBy": "agent"');

    await client.close();
    await server.close();
  });

  it("reports a validation failure as a tool error, not a crash", async () => {
    const stores = fakeStores();
    const { server, client } = await connect(stores);

    const result = await client.callTool({
      name: "create_spec",
      arguments: {
        suite: "demo",
        path: "../escape.spec.ts",
        content: "x",
      },
    });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain("path");

    await client.close();
    await server.close();
  });
});
