import { describe, expect, it, mock } from "bun:test";
import { Hono } from "hono";

import { testCycleRoutes } from "../src/routes/test-cycles";
import {
  TestCycleError,
  type TestCycleService,
} from "../src/lib/test-cycle-service";
import type { TestCycle } from "../src/lib/test-cycle-model";
import type { AppBindings, VerifyToken } from "../src/types";

const USER = { subject: "user-1", groups: ["nyawit-admins"], claims: {} };

const verifyToken: VerifyToken = async (token) => {
  if (token !== "good") {
    throw new Error("bad token");
  }
  return USER;
};

const PORTAL_GROUPS = ["nyawit-admins"];

function testCycle(overrides: Partial<TestCycle> = {}): TestCycle {
  return {
    id: "cycle_1",
    specId: "spec_1",
    specName: "Reserve stock",
    specPath: "e2e/ReserveStock.spec.ts",
    suiteKey: "demo",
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
    createdBy: "user",
    metadata: {},
    createdAt: "2026-01-01T00:00:00.000Z",
    completedAt: null,
    abandonedAt: null,
    definitionOfDone: { passed: false, checks: [] },
    ...overrides,
  };
}

function makeRoute(serviceOverrides: Record<string, unknown> = {}) {
  const cycle = testCycle();
  const mocks = {
    start: mock(async () => ({ cycle, created: true })),
    runStage: mock(async () => ({
      cycle,
      run: { id: "run_1", status: "failed" },
    })),
    get: mock(async (id: string) => (id === cycle.id ? cycle : null)),
    currentForSpec: mock(async () => cycle),
    list: mock(async () => [cycle]),
    abandon: mock(async () => cycle),
    statusForSpec: mock(async () => ({
      current: null,
      latest: cycle,
      next: "Run stage red.",
    })),
  };

  const service = {
    ...mocks,
    ...serviceOverrides,
  } as unknown as TestCycleService;

  const app = new Hono<AppBindings>();
  app.route("/api", testCycleRoutes(verifyToken, service, PORTAL_GROUPS));
  return { app, mocks, cycle };
}

const auth = { authorization: "Bearer good" };

describe("test cycle routes", () => {
  it("refuses an unauthenticated request", async () => {
    const { app } = makeRoute();
    const response = await app.request("/api/test-cycles");
    expect(response.status).toBe(401);
  });

  it("lists test cycles", async () => {
    const { app, mocks } = makeRoute();
    const response = await app.request("/api/test-cycles", { headers: auth });

    expect(response.status).toBe(200);
    expect(mocks.list).toHaveBeenCalled();
  });

  it("reads one cycle and answers 404 for an unknown id", async () => {
    const { app } = makeRoute();

    const found = await app.request("/api/test-cycles/cycle_1", { headers: auth });
    expect(found.status).toBe(200);

    const missing = await app.request("/api/test-cycles/cycle_x", { headers: auth });
    expect(missing.status).toBe(404);
  });

  it("starts a cycle for a spec", async () => {
    const { app, mocks } = makeRoute();
    const response = await app.request("/api/specs/spec_1/test-cycles", {
      method: "POST",
      headers: auth,
    });

    expect(response.status).toBe(201);
    expect(mocks.start).toHaveBeenCalled();
    const body = (await response.json()) as { created: boolean };
    expect(body.created).toBe(true);
  });

  it("runs the next stage", async () => {
    const { app, mocks } = makeRoute();
    const response = await app.request("/api/test-cycles/cycle_1/run", {
      method: "POST",
      headers: { ...auth, "content-type": "application/json" },
      body: JSON.stringify({ stage: "red" }),
    });

    expect(response.status).toBe(201);
    expect(mocks.runStage).toHaveBeenCalled();
  });

  it("rejects a run without a known stage", async () => {
    const { app } = makeRoute();
    const response = await app.request("/api/test-cycles/cycle_1/run", {
      method: "POST",
      headers: { ...auth, "content-type": "application/json" },
      body: JSON.stringify({ stage: "blue" }),
    });

    expect(response.status).toBe(422);
  });

  it("maps a stale cycle to 409", async () => {
    const { app } = makeRoute({
      runStage: mock(async () => {
        throw new TestCycleError(409, "The spec changed after red.");
      }),
    });
    const response = await app.request("/api/test-cycles/cycle_1/run", {
      method: "POST",
      headers: { ...auth, "content-type": "application/json" },
      body: JSON.stringify({ stage: "green" }),
    });

    expect(response.status).toBe(409);
  });

  it("abandons a cycle", async () => {
    const { app, mocks } = makeRoute();
    const response = await app.request("/api/test-cycles/cycle_1/abandon", {
      method: "POST",
      headers: auth,
    });

    expect(response.status).toBe(200);
    expect(mocks.abandon).toHaveBeenCalled();
  });

  it("reports the current cycle for a spec", async () => {
    const { app } = makeRoute();
    const response = await app.request("/api/specs/spec_1/test-cycle", {
      headers: auth,
    });

    expect(response.status).toBe(200);
    const body = (await response.json()) as { next: string };
    expect(body.next).toContain("red");
  });
});
