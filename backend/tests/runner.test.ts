import { describe, expect, it } from "bun:test";

import {
  createHttpRunner,
  type Runner,
  type RunnerRequest,
  type RunnerResult,
} from "../src/lib/runner";
import { createRunService } from "../src/lib/run-service";

const request: RunnerRequest = {
  runId: "run_test",
  files: [],
  spec: "e2e/spec.spec.ts",
  env: {},
  browser: "chromium",
  baseUrl: null,
  timeoutMs: 20,
};

function okResult(): RunnerResult {
  return {
    exitCode: 0,
    output: "1 passing",
    report: {
      tests: [
        {
          title: "passes",
          fullTitle: "Suite › passes",
          state: "passed",
          durationMs: 5,
          errorMessage: null,
          errorStack: null,
          requests: [],
          console: [],
        },
      ],
      missingTests: 0,
      browser: "chromium",
      durationMs: 5,
      screenshots: [],
      traceAttachments: [],
    },
    traces: [],
    timedOut: false,
    cancelled: false,
    error: null,
  };
}

function resultPayload(): Record<string, unknown> {
  return {
    exitCode: 0,
    output: "1 passing",
    report: { browserName: "chromium", suites: [] },
    httpCalls: [],
    console: [],
    screenshots: [],
    traces: [],
    timedOut: false,
    cancelled: false,
    error: null,
  };
}

function urlOf(input: string | URL | Request): string {
  if (typeof input === "string") {
    return input;
  }
  if (input instanceof URL) {
    return input.href;
  }
  return input.url;
}

describe("http runner", () => {
  it("submits a run asynchronously and polls until it finishes", async () => {
    const calls: string[] = [];
    let polls = 0;
    const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = urlOf(input);
      calls.push(`${init?.method ?? "GET"} ${url}`);
      if (init?.method === "POST" && url.endsWith("/run")) {
        return Response.json({ runId: "run_test", status: "queued" }, { status: 202 });
      }
      polls += 1;
      if (polls === 1) {
        return Response.json({ runId: "run_test", status: "queued" });
      }
      if (polls === 2) {
        return Response.json({ runId: "run_test", status: "running" });
      }
      return Response.json({
        runId: "run_test",
        status: "finished",
        result: resultPayload(),
      });
    }) as typeof fetch;

    const runner = createHttpRunner(
      { url: "http://runner", token: null, pollIntervalMs: 1 },
      fetchImpl,
    );
    const result = await runner.execute(request);

    expect(result.timedOut).toBe(false);
    expect(result.error).toBeNull();
    expect(result.exitCode).toBe(0);
    expect(calls[0]).toBe("POST http://runner/run");
    expect(calls.filter((call) => call.startsWith("GET "))).toHaveLength(3);
  });

  it("does not time out a run that waits in the runner queue past timeoutMs", async () => {
    const acceptedAt = Date.now();
    let running = false;
    const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = urlOf(input);
      if (init?.method === "POST" && url.endsWith("/run")) {
        return Response.json({ runId: "run_test", status: "queued" }, { status: 202 });
      }
      if (Date.now() - acceptedAt < 40) {
        return Response.json({ runId: "run_test", status: "queued" });
      }
      if (!running) {
        running = true;
        return Response.json({ runId: "run_test", status: "running" });
      }
      return Response.json({
        runId: "run_test",
        status: "finished",
        result: resultPayload(),
      });
    }) as typeof fetch;

    const runner = createHttpRunner(
      { url: "http://runner", token: null, pollIntervalMs: 2 },
      fetchImpl,
    );
    const result = await runner.execute(request);

    expect(Date.now() - acceptedAt).toBeGreaterThanOrEqual(40);
    expect(result.timedOut).toBe(false);
    expect(result.error).toBeNull();
    expect(result.exitCode).toBe(0);
  });

  it("does not report a timeout when a queued run loses its runner", async () => {
    const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = urlOf(input);
      if (init?.method === "POST" && url.endsWith("/run")) {
        return Response.json({ runId: "run_test", status: "queued" }, { status: 202 });
      }
      throw new Error("connection refused");
    }) as typeof fetch;

    const runner = createHttpRunner(
      { url: "http://runner", token: null, pollIntervalMs: 1 },
      fetchImpl,
    );
    const result = await runner.execute(request);

    expect(result.timedOut).toBe(false);
    expect(result.error).toContain("connection refused");
  });

  it("still accepts a synchronous runner response", async () => {
    const fetchImpl = (async () =>
      Response.json(resultPayload())) as unknown as typeof fetch;
    const runner = createHttpRunner(
      { url: "http://runner", token: null, pollIntervalMs: 1 },
      fetchImpl,
    );
    const result = await runner.execute(request);

    expect(result.exitCode).toBe(0);
    expect(result.timedOut).toBe(false);
  });
});

describe("run admission control", () => {
  const target = {
    specId: "s1",
    specName: "Spec",
    specPath: "e2e/spec.spec.ts",
    specContent: "test",
    specEnv: {},
    suiteId: "p1",
    suiteKey: "demo",
    suiteBaseUrl: null,
    suiteBaseUrlByEnvironment: {},
    suiteBrowser: "chromium",
    suiteEnv: {},
    suiteEnvByEnvironment: {},
    specStage: "green",
    specVersion: 1,
    assetIds: [],
  };

  function storeFor() {
    return {
      getRunTarget: async () => target,
      recordRun: async (input: { result: { status: string } }) => ({
        id: "r1",
        status: input.result.status,
      }),
    } as never;
  }

  it("queues excess runs on the backend instead of submitting them to the runner", async () => {
    const calls: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const runner: Runner = {
      kind: "http",
      async execute(runRequest) {
        calls.push(runRequest.runId);
        if (calls.length === 1) {
          await gate;
        }
        return okResult();
      },
    };
    const service = createRunService({
      store: storeFor(),
      runner,
      timeoutMs: 1000,
      maxConcurrentRuns: 1,
    });

    const first = service.run({ specId: "s1", triggeredBy: null });
    while (calls.length === 0) {
      await Bun.sleep(0);
    }

    const second = service.run({ specId: "s2", triggeredBy: null });
    await Bun.sleep(10);
    expect(calls).toHaveLength(1);

    release();
    const [a, b] = await Promise.all([first, second]);
    expect((a as unknown as { status: string }).status).toBe("passed");
    expect((b as unknown as { status: string }).status).toBe("passed");
    expect(calls).toHaveLength(2);
  });

  it("cancels a run waiting in the backend queue without submitting it", async () => {
    const calls: string[] = [];
    let targets = 0;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const runner: Runner = {
      kind: "http",
      async execute(runRequest) {
        calls.push(runRequest.runId);
        if (calls.length === 1) {
          await gate;
        }
        return okResult();
      },
      async cancel() {
        return true;
      },
    };
    const service = createRunService({
      store: {
        getRunTarget: async () => {
          targets += 1;
          return target;
        },
        recordRun: async (input: { result: { status: string } }) => ({
          id: "r1",
          status: input.result.status,
        }),
      } as never,
      runner,
      timeoutMs: 1000,
      maxConcurrentRuns: 1,
    });

    const first = service.run({ specId: "s1", triggeredBy: null });
    while (calls.length === 0) {
      await Bun.sleep(0);
    }

    const second = service.run({ specId: "s2", triggeredBy: null });
    while (targets < 2) {
      await Bun.sleep(0);
    }
    await Bun.sleep(5);
    expect(await service.cancel("s2")).toBe(true);

    release();
    const [, cancelled] = await Promise.all([first, second]);
    expect((cancelled as unknown as { status: string }).status).toBe("cancelled");
    expect(calls).toHaveLength(1);
  });
});
