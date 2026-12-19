import { describe, expect, it, mock } from "bun:test";

import { e2eFlowRoutes } from "../src/routes/e2e-flows";
import {
  authHeaders,
  coverageUser,
  jsonHeaders,
  mountRoutes,
  tokenFor,
} from "./coverage-route-helpers";

describe("e2e flow route coverage", () => {
  const suite = {
    id: "suite_1",
    key: "demo",
    name: "Demo",
    baseUrl: null,
    baseUrlByEnvironment: {},
    env: {},
    envByEnvironment: {},
    browser: "chromium",
    specPattern: "e2e/**/*.spec.ts",
    description: null,
    metadata: {},
    specCount: 1,
    createdAt: null,
    updatedAt: null,
  };
  const spec = {
    id: "spec_1",
    suiteId: "suite_1",
    suiteKey: "demo",
    path: "e2e/Checkout.spec.ts",
    name: "Checkout",
    description: null,
    stage: "green",
    sizeBytes: 10,
    checksum: "abc",
    lastStatus: null,
    lastRunAt: null,
    createdAt: null,
    updatedAt: null,
    content: "// checkout",
    env: {},
    envByEnvironment: {},
    metadata: {},
    versions: [],
    createdBy: null,
    updatedBy: null,
  };
  const flow = {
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
        specId: "spec_1",
        suiteId: "suite_1",
        specName: "Checkout",
        target: "demo · e2e/Checkout.spec.ts",
        nameOverride: null,
        delaySeconds: 1,
        label: "Checkout",
        broken: false,
        metadata: {},
        createdAt: null,
      },
    ],
    createdBy: "user-1",
    updatedBy: "user-1",
  };
  const flowRun = {
    id: "fr_1",
    flowId: "flow_1",
    flowKey: "checkout",
    flowName: "Checkout",
    status: "passed",
    stage: "green",
    expectation: "met",
    totalSteps: 1,
    passedSteps: 1,
    failedSteps: 0,
    skippedSteps: 0,
    durationMs: 10,
    failedStepName: null,
    error: null,
    triggeredBy: "user-1",
    startedAt: null,
    finishedAt: null,
    createdAt: null,
    env: { tenant: "t1" },
    metadata: {},
    steps: [],
  };

  function makeStore(overrides: Record<string, unknown> = {}) {
    return {
      listFlows: mock(async () => [flow]),
      getFlow: mock(async (id: string) =>
        id === "flow_1" || id === "checkout" ? flow : null,
      ),
      createFlow: mock(async (input: Record<string, unknown>) => ({
        ...flow,
        ...input,
        id: "flow_new",
      })),
      replaceFlow: mock(async (id: string, input: Record<string, unknown>) => ({
        ...flow,
        ...input,
        id,
      })),
      deleteFlow: mock(async (id: string) => id === "flow_1"),
      getRunTarget: mock(async () => null),
      listRuns: mock(async () => [flowRun]),
      getRun: mock(async (id: string) => (id === "fr_1" ? flowRun : null)),
      recordRun: mock(async () => flowRun),
      deleteRun: mock(async (id: string) => id === "fr_1"),
      runSummaries: mock(async () => new Map()),
      ...overrides,
    };
  }

  function makeRunner(overrides: Record<string, unknown> = {}) {
    return {
      run: mock(async () => flowRun),
      running: mock(() => false),
      cancel: mock(async () => true),
      progress: mock((flowId: string) => ({
        flowId,
        status: "idle",
        totalSteps: 0,
        completedSteps: 0,
        currentStep: null,
        percent: 0,
        startedAt: null,
        updatedAt: null,
      })),
      ...overrides,
    };
  }

  function makeSuiteStore(overrides: Record<string, unknown> = {}) {
    return {
      listSuites: mock(async () => [suite]),
      listSpecs: mock(async () => [spec]),
      getSpec: mock(async (id: string) => (id === "spec_1" ? spec : null)),
      ...overrides,
    };
  }

  function makeApp(
    store: ReturnType<typeof makeStore> = makeStore(),
    runner: ReturnType<typeof makeRunner> = makeRunner(),
    suiteStore: ReturnType<typeof makeSuiteStore> = makeSuiteStore(),
  ) {
    return mountRoutes(
      e2eFlowRoutes(
        tokenFor(coverageUser),
        store as never,
        runner as never,
        suiteStore as never,
        ["admins"],
      ),
    );
  }

  const flowPayload = {
    key: "checkout",
    name: "Checkout",
    description: null,
    stage: "green",
    env: { tenant: "t1" },
    envByEnvironment: {},
    metadata: {},
    steps: [
      {
        kind: "spec",
        specId: "spec_1",
        nameOverride: "Checkout",
        delaySeconds: 1,
        metadata: {},
      },
    ],
  };

  it("serves the catalog and resolves flow filters for run lists", async () => {
    const store = makeStore();
    const app = makeApp(store);

    const catalog = await app.request("/catalog", { headers: authHeaders });
    expect(catalog.status).toBe(200);
    const catalogBody = (await catalog.json()) as {
      stepKinds: { value: string }[];
      statuses: { value: string }[];
      stepStatuses: { value: string }[];
      stages: { value: string }[];
    };
    expect(catalogBody.stepKinds.map((entry) => entry.value)).toEqual(["spec"]);
    expect(catalogBody.statuses.map((entry) => entry.value)).toContain("passed");
    expect(catalogBody.stepStatuses.map((entry) => entry.value)).toContain("skipped");
    expect(catalogBody.stages.map((entry) => entry.value)).toEqual([
      "red",
      "green",
      "refactor",
    ]);

    const runs = await app.request("/runs", { headers: authHeaders });
    expect(runs.status).toBe(200);
    expect(await runs.json()).toMatchObject({ runs: [flowRun] });
    expect(store.listRuns).toHaveBeenLastCalledWith({
      flowId: null,
      status: null,
      limit: null,
    });

    await app.request("/runs?flow=flow_1&status=passed&limit=5", {
      headers: authHeaders,
    });
    expect(store.listRuns).toHaveBeenLastCalledWith({
      flowId: "flow_1",
      status: "passed",
      limit: 5,
    });

    await app.request("/runs?flow=missing", { headers: authHeaders });
    expect(store.listRuns).toHaveBeenLastCalledWith({
      flowId: "missing",
      status: null,
      limit: null,
    });
  });

  it("gets and deletes flow runs with missing resource handling", async () => {
    const app = makeApp();

    const found = await app.request("/runs/fr_1", { headers: authHeaders });
    expect(found.status).toBe(200);
    expect(await found.json()).toMatchObject({ id: "fr_1", flowId: "flow_1" });

    const missing = await app.request("/runs/missing", { headers: authHeaders });
    expect(missing.status).toBe(404);

    const deleted = await app.request("/runs/fr_1", {
      method: "DELETE",
      headers: authHeaders,
    });
    expect(deleted.status).toBe(200);
    expect(await deleted.json()).toEqual({ ok: true });

    const deleteMissing = await app.request("/runs/missing", {
      method: "DELETE",
      headers: authHeaders,
    });
    expect(deleteMissing.status).toBe(404);
  });

  it("starts flow runs from the collection and succeeds or maps missing flows", async () => {
    const runner = makeRunner();
    const app = makeApp(makeStore(), runner);

    const invalid = await app.request("/runs", {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ flowId: "" }),
    });
    expect(invalid.status).toBe(422);

    const created = await app.request("/runs", {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({
        flowId: "flow_1",
        env: { tenant: "t1" },
        environment: "dev",
      }),
    });
    expect(created.status).toBe(201);
    expect(await created.json()).toMatchObject({ id: "fr_1", flowId: "flow_1" });
    expect(runner.run).toHaveBeenCalledWith({
      flowId: "flow_1",
      env: { tenant: "t1" },
      environment: "dev",
      triggeredBy: "user-1",
    });

    const missingApp = makeApp(
      makeStore(),
      makeRunner({ run: mock(async () => null) }),
    );
    const missing = await missingApp.request("/runs", {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ flowId: "missing" }),
    });
    expect(missing.status).toBe(422);
  });

  it("lists and creates flows, validates steps and maps duplicates", async () => {
    const store = makeStore();
    const suiteStore = makeSuiteStore();
    const app = makeApp(store, makeRunner(), suiteStore);

    const listed = await app.request("/?search=check", { headers: authHeaders });
    expect(listed.status).toBe(200);
    expect(await listed.json()).toMatchObject({ flows: [flow] });
    expect(store.listFlows).toHaveBeenCalledWith({ search: "check" });

    const invalid = await app.request("/", {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ key: "", name: "" }),
    });
    expect(invalid.status).toBe(422);

    const created = await app.request("/", {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify(flowPayload),
    });
    expect(created.status).toBe(201);
    expect(await created.json()).toMatchObject({ id: "flow_new", key: "checkout" });
    expect(suiteStore.getSpec).toHaveBeenCalledWith("spec_1");

    const missingSpec = await app.request("/", {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({
        ...flowPayload,
        steps: [{ ...flowPayload.steps[0], specId: "missing" }],
      }),
    });
    expect(missingSpec.status).toBe(422);

    const duplicateApp = makeApp(
      makeStore({
        createFlow: mock(async () => {
          throw Object.assign(new Error("duplicate"), { code: "23505" });
        }),
      }),
      makeRunner(),
      suiteStore,
    );
    const duplicate = await duplicateApp.request("/", {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify(flowPayload),
    });
    expect(duplicate.status).toBe(409);
  });

  it("serves candidates, progress and cancellation", async () => {
    const runner = makeRunner({ cancel: mock(async () => false) });
    const app = makeApp(makeStore(), runner);

    const maybeCandidates = await app.request("/candidates", {
      headers: authHeaders,
    });
    expect(maybeCandidates.status).toBe(200);
    expect(await maybeCandidates.json()).toMatchObject({
      suites: [{ id: "suite_1", key: "demo", name: "Demo", specCount: 1 }],
      specs: [
        {
          id: "spec_1",
          suiteId: "suite_1",
          name: "Checkout",
          target: "demo · e2e/Checkout.spec.ts",
        },
      ],
    });

    const flowCandidates = await app.request("/flow_1/candidates", {
      headers: authHeaders,
    });
    expect(flowCandidates.status).toBe(200);

    const progress = await app.request("/flow_1/progress", {
      headers: authHeaders,
    });
    expect(progress.status).toBe(200);
    expect(await progress.json()).toMatchObject({
      flowId: "flow_1",
      status: "idle",
      percent: 0,
    });

    const cancelled = await app.request("/flow_1/cancel", {
      method: "POST",
      headers: authHeaders,
    });
    expect(cancelled.status).toBe(200);
    expect(await cancelled.json()).toEqual({ ok: true, cancelled: false });
    expect(runner.cancel).toHaveBeenCalledWith("flow_1");
  });

  it("runs a specific flow, handles validation and missing flows", async () => {
    const runner = makeRunner();
    const app = makeApp(makeStore(), runner);

    const invalid = await app.request("/flow_1/run", {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ environment: "" }),
    });
    expect(invalid.status).toBe(422);

    const ran = await app.request("/flow_1/run", {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ env: { tenant: "t1" }, environment: "dev" }),
    });
    expect(ran.status).toBe(201);
    expect(await ran.json()).toMatchObject({ id: "fr_1" });
    expect(runner.run).toHaveBeenCalledWith({
      flowId: "flow_1",
      env: { tenant: "t1" },
      environment: "dev",
      triggeredBy: "user-1",
    });

    const emptyBody = await app.request("/flow_1/run", {
      method: "POST",
      headers: authHeaders,
    });
    expect(emptyBody.status).toBe(201);
    expect(runner.run).toHaveBeenLastCalledWith({
      flowId: "flow_1",
      env: {},
      environment: undefined,
      triggeredBy: "user-1",
    });

    const missingApp = makeApp(
      makeStore(),
      makeRunner({ run: mock(async () => null) }),
    );
    const missing = await missingApp.request("/flow_1/run", {
      method: "POST",
      headers: authHeaders,
    });
    expect(missing.status).toBe(404);
  });

  it("gets, updates and deletes flows with validation and duplicate handling", async () => {
    const store = makeStore();
    const suiteStore = makeSuiteStore();
    const app = makeApp(store, makeRunner(), suiteStore);

    const found = await app.request("/flow_1", { headers: authHeaders });
    expect(found.status).toBe(200);
    expect(await found.json()).toMatchObject({ id: "flow_1", key: "checkout" });

    const missingFlow = await app.request("/missing", { headers: authHeaders });
    expect(missingFlow.status).toBe(404);

    const missingUpdate = await app.request("/missing", {
      method: "PUT",
      headers: jsonHeaders(),
      body: JSON.stringify({ name: "Nope" }),
    });
    expect(missingUpdate.status).toBe(404);

    const updated = await app.request("/flow_1", {
      method: "PUT",
      headers: jsonHeaders(),
      body: JSON.stringify({
        name: "Updated Checkout",
        description: "Updated description",
        stage: "red",
        env: { tenant: "t2" },
        metadata: { ticket: "ABC" },
      }),
    });
    expect(updated.status).toBe(200);
    expect(await updated.json()).toMatchObject({
      id: "flow_1",
      name: "Updated Checkout",
      description: "Updated description",
      stage: "red",
    });
    expect(suiteStore.getSpec).toHaveBeenCalledWith("spec_1");

    const updatedWithSteps = await app.request("/flow_1", {
      method: "PUT",
      headers: jsonHeaders(),
      body: JSON.stringify({
        steps: [
          {
            kind: "spec",
            specId: "spec_1",
            nameOverride: "New Step",
            delaySeconds: 2,
            metadata: {},
          },
        ],
      }),
    });
    expect(updatedWithSteps.status).toBe(200);

    const noDescription = await app.request("/flow_1", {
      method: "PUT",
      headers: jsonHeaders(),
      body: JSON.stringify({ description: null }),
    });
    expect(noDescription.status).toBe(200);

    const badStep = await app.request("/flow_1", {
      method: "PUT",
      headers: jsonHeaders(),
      body: JSON.stringify({
        steps: [{ kind: "spec", specId: "missing", delaySeconds: 1, metadata: {} }],
      }),
    });
    expect(badStep.status).toBe(422);

    const duplicateApp = makeApp(
      makeStore({
        replaceFlow: mock(async () => {
          throw Object.assign(new Error("duplicate"), { code: "23505" });
        }),
      }),
      makeRunner(),
      suiteStore,
    );
    const duplicate = await duplicateApp.request("/flow_1", {
      method: "PUT",
      headers: jsonHeaders(),
      body: JSON.stringify({ key: "demo" }),
    });
    expect(duplicate.status).toBe(409);

    const deleted = await app.request("/flow_1", {
      method: "DELETE",
      headers: authHeaders,
    });
    expect(deleted.status).toBe(200);
    expect(await deleted.json()).toEqual({ ok: true });

    const deleteMissing = await app.request("/missing", {
      method: "DELETE",
      headers: authHeaders,
    });
    expect(deleteMissing.status).toBe(404);
  });
});
