import { afterAll, beforeAll, beforeEach, describe, expect, it, mock } from "bun:test";
import { Hono } from "hono";

import { createDatabase, migrate } from "../src/db/client";
import {
  RUN_STATUSES,
  defaultSpecName,
  isSafeSpecPath,
  normaliseSpecPath,
  resolveRunOutcome,
  summariseRuns,
  specFileName,
  specPathFromName,
  toPascalCase,
} from "../src/lib/suite-model";
import {
  suiteSchema,
  runSchema,
  specSchema,
  toSpecInput,
} from "../src/lib/suite-validation";
import {
  checksumOf,
  createSuiteStore,
  getRun,
  getRunScreenshot,
  getSpec,
  listSpecs,
  runSummariesForSpecs,
} from "../src/lib/suite-store";
import {
  createRunService,
} from "../src/lib/run-service";
import {
  toEnvArgument,
  truncateOutput,
  type Runner,
  type RunnerResult,
} from "../src/lib/runner";
import { mergeEnv, mergeEnvLayers } from "../src/lib/env-layers";
import { buildWorkspace } from "../src/lib/workspace";
import {
  parseRunReport,
  parseScreenshots,
  extractRunFailure,
} from "../src/lib/run-report";
import { suiteRoutes } from "../src/routes/suites";
import type { AppBindings, VerifyToken } from "../src/types";


const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? "postgres://probe:probe@127.0.0.1:55432/probe";

const RESERVE_STOCK = `import { test, expect, env } from "../qa/fixture"

test.describe("Reserve Stock", () => {
  test("Successfully Reserve Stock", async ({ qa }) => {
    const res = await qa.request({
      method: "POST",
      url: env("url_demo") + "/v3/reserve-stock",
    })
    expect(res.status(), "status").toBe(200)
  })
})
`;

function suitePayload(overrides: Record<string, unknown> = {}) {
  return {
    key: "demo",
    name: "Demo",
    baseUrl: "https://demo.example.com",
    env: { url_demo: "https://demo.example.com", tenant_id: "t1" },
    browser: "chromium",
    specPattern: "e2e/**/*.spec.ts",
    description: null,
    metadata: {},
    ...overrides,
  };
}

function specPayload(suiteId: string, overrides: Record<string, unknown> = {}) {
  return {
    suiteId,
    path: "e2e/reserveStock.spec.ts",
    name: "Reserve Stock",
    description: null,
    content: RESERVE_STOCK,
    env: {},
    metadata: {},
    ...overrides,
  };
}

function stubRunner(result: Partial<RunnerResult> = {}): Runner & {
  calls: Parameters<Runner["execute"]>[0][];
} {
  const calls: Parameters<Runner["execute"]>[0][] = [];

  return {
    kind: "http",
    calls,
    async execute(request) {
      calls.push(request);
      return {
        exitCode: 0,
        output: "1 passing",
        timedOut: false,
        cancelled: false,
        error: null,
        report: {
          tests: [
            {
              title: "Successfully Reserve Stock",
              fullTitle: "Reserve Stock › Successfully Reserve Stock",
              state: "passed",
              durationMs: 120,
              errorMessage: null,
              errorStack: null,
              requests: [],
            },
          ],
          missingTests: 0,
          browser: "chromium",
          durationMs: 1_200,
          screenshots: [],
        },
        ...result,
      };
    },
  };
}

describe("suite model", () => {
  it("keeps unavailable in the vocabulary", () => {
    expect(RUN_STATUSES).toContain("unavailable");
    expect(RUN_STATUSES).not.toContain("passed_unknown");
  });

  it("accepts both prefixed and bare spec paths", () => {
    expect(normaliseSpecPath("playwright/e2e/ReserveStock.spec.ts")).toBe(
      "e2e/ReserveStock.spec.ts",
    );
    expect(normaliseSpecPath("cypress/e2e/legacy.cy.js")).toBe("e2e/legacy.cy.js");
    expect(normaliseSpecPath("./e2e/ReserveStock.spec.ts")).toBe("e2e/ReserveStock.spec.ts");
    expect(normaliseSpecPath("/e2e//a.spec.ts")).toBe("e2e/a.spec.ts");
    expect(normaliseSpecPath("e2e\\windows\\a.spec.ts")).toBe("e2e/windows/a.spec.ts");
  });

  it("rejects paths that could escape the workspace", () => {
    expect(isSafeSpecPath("../../etc/passwd.spec.ts")).toBe(false);
    expect(isSafeSpecPath("/absolute.spec.ts")).toBe(false);
    expect(isSafeSpecPath("e2e/with space.spec.ts")).toBe(false);
    expect(isSafeSpecPath("e2e/not-a-spec.ts")).toBe(false);
    expect(isSafeSpecPath("e2e/legacy.cy.js")).toBe(false);
    expect(isSafeSpecPath("e2e/")).toBe(false);
    expect(isSafeSpecPath("e2e/ReserveStock.spec.ts")).toBe(true);
    expect(isSafeSpecPath("e2e/deep/nested/app.spec.js")).toBe(true);
  });

  it("derives a name and file name from a path", () => {
    expect(specFileName("e2e/nested/a.spec.ts")).toBe("a.spec.ts");
    expect(defaultSpecName("e2e/nested/a.spec.ts")).toBe("a");
    expect(defaultSpecName("e2e/a.spec.js")).toBe("a");
  });

  it("derives one PascalCase identity and path from a name", () => {
    expect(toPascalCase("creates an order")).toBe("CreatesAnOrder");
    expect(toPascalCase("reserveStock")).toBe("ReserveStock");
    expect(toPascalCase("API check")).toBe("ApiCheck");
    expect(specPathFromName("creates an order")).toBe("e2e/CreatesAnOrder.spec.ts");
  });

  it("resolves an outcome from the exit code and the failures", () => {
    expect(
      resolveRunOutcome({ exitCode: 0, failedTests: 0, totalTests: 3, timedOut: false }),
    ).toBe("passed");

    expect(
      resolveRunOutcome({ exitCode: 0, failedTests: 1, totalTests: 3, timedOut: false }),
    ).toBe("failed");

    expect(
      resolveRunOutcome({ exitCode: 0, failedTests: 0, totalTests: 0, timedOut: false }),
    ).toBe("errored");

    expect(
      resolveRunOutcome({ exitCode: 1, failedTests: 0, totalTests: 0, timedOut: false }),
    ).toBe("errored");

    expect(
      resolveRunOutcome({ exitCode: 0, failedTests: 0, totalTests: 3, timedOut: true }),
    ).toBe("errored");
  });

  it("summarises runs, treating queued as in flight", () => {
    const summary = summariseRuns([
      { status: "passed" },
      { status: "failed" },
      { status: "queued" },
      { status: "unavailable" },
      { status: "errored" },
      { status: "cancelled" },
    ]);

    expect(summary.total).toBe(6);
    expect(summary.passed).toBe(1);
    expect(summary.failed).toBe(1);
    expect(summary.running).toBe(1);
    expect(summary.unavailable).toBe(1);
    expect(summary.errored).toBe(1);
    expect(summary.cancelled).toBe(1);
    expect(summary.latestStatus).toBe("passed");
  });

  it("returns a zero summary for no runs", () => {
    const summary = summariseRuns([]);
    expect(summary.total).toBe(0);
    expect(summary.latestStatus).toBeNull();
  });
});

describe("suite validation", () => {
  it("normalises a suite key to a slug", () => {
    expect(suiteSchema.parse(suitePayload({ key: "  Demo " })).key).toBe(
      "demo",
    );
    expect(suiteSchema.parse(suitePayload({ key: "my app" })).key).toBe("my-app");
  });

  it("rejects a key that cannot be a folder name", () => {
    expect(suiteSchema.safeParse(suitePayload({ key: "-bad" })).success).toBe(
      false,
    );
    expect(suiteSchema.safeParse(suitePayload({ key: "" })).success).toBe(false);
  });

  it("coerces env values to strings, because --env is flat", () => {
    const parsed = suiteSchema.parse(
      suitePayload({ env: { flag: true, retries: 2, token: "abc" } }),
    );

    expect(parsed.env).toEqual({ flag: "true", retries: "2", token: "abc" });
  });

  it("keeps non-blank per-environment base URLs", () => {
    const parsed = suiteSchema.parse(
      suitePayload({
        baseUrlByEnvironment: {
          staging: "  https://staging.example.com  ",
          prod: "https://example.com",
          sandbox: "   ",
        },
      }),
    );

    expect(parsed.baseUrlByEnvironment).toEqual({
      staging: "https://staging.example.com",
      prod: "https://example.com",
    });
  });

  it("normalises a spec path and defaults the name", () => {
    const parsed = specSchema.parse(
      specPayload("p1", { path: "playwright/e2e/orders/List.spec.ts", name: undefined }),
    );

    expect(parsed.path).toBe("e2e/orders/List.spec.ts");
    expect(toSpecInput(parsed).name).toBe("List");
  });

  it("keeps an explicit spec name", () => {
    const parsed = specSchema.parse(specPayload("p1", { name: "Order list" }));
    expect(toSpecInput(parsed).name).toBe("Order list");
  });

  it("defaults a spec to the green stage and keeps an explicit one", () => {
    expect(specSchema.parse(specPayload("p1")).stage).toBe("green");

    const red = specSchema.parse(specPayload("p1", { stage: "red" }));
    expect(toSpecInput(red).stage).toBe("red");

    const refactor = specSchema.parse(specPayload("p1", { stage: "refactor" }));
    expect(toSpecInput(refactor).stage).toBe("refactor");

    expect(
      specSchema.safeParse(specPayload("p1", { stage: "blue" })).success,
    ).toBe(false);
  });

  it("rejects an unsafe spec path with a readable message", () => {
    const result = specSchema.safeParse(specPayload("p1", { path: "../../x.spec.ts" }));
    expect(result.success).toBe(false);
  });

  it("rejects an over-large spec", () => {
    const result = specSchema.safeParse(
      specPayload("p1", { content: "x".repeat(300_000) }),
    );
    expect(result.success).toBe(false);
  });

  it("validates a run request", () => {
    const parsed = runSchema.parse({
      specId: "s1",
      env: { tenant_id: "t2" },
      browser: "chrome",
      baseUrl: "https://x.example.com",
    });

    expect(parsed.specId).toBe("s1");
    expect(parsed.env).toEqual({ tenant_id: "t2" });

    expect(runSchema.safeParse({ specId: "" }).success).toBe(false);
  });

  it("computes a stable checksum", () => {
    expect(checksumOf("a")).toBe(checksumOf("a"));
    expect(checksumOf("a")).not.toBe(checksumOf("b"));
    expect(checksumOf("a")).toHaveLength(64);
  });
});

describe("workspace", () => {
  it("generates a config, an evidence fixture and the spec", () => {
    const files = buildWorkspace({
      specPath: "e2e/ReserveStock.spec.ts",
      content: RESERVE_STOCK,
      baseUrl: "https://demo.example.com",
    });

    expect(files).toHaveLength(3);

    const paths = files.map((file) => file.path);
    expect(paths).toContain("playwright.config.js");
    expect(paths).toContain("qa/fixture.ts");
    expect(paths).toContain("e2e/ReserveStock.spec.ts");

    const spec = files.find((file) => file.path === "e2e/ReserveStock.spec.ts");
    expect(spec?.content).toBe(RESERVE_STOCK);

    const config = files.find((file) => file.path === "playwright.config.js");
    expect(config?.content).not.toContain('require("@playwright/test")');
    expect(config?.content).toContain("testMatch");
    expect(config?.content).toContain(".qa-run");
    expect(config?.content).toContain("report.json");
    expect(config?.content).toContain("https://demo.example.com");
    expect(config?.content).toContain('trace: "retain-on-failure"');
  });

  it("records HTTP evidence without changing the response", () => {
    const files = buildWorkspace({
      specPath: "e2e/a.spec.ts",
      content: "// a",
    });
    const support = files.find((file) => file.path === "qa/fixture.ts");

    expect(support?.content).toContain('page.on("response"');
    expect(support?.content).toContain('page.on("requestfailed"');
    expect(support?.content).toContain("http-calls.json");
    expect(support?.content).toContain("} catch {");
    expect(support?.content).not.toContain("MAX_BODY");
    expect(support?.content).toContain("serializeBody");
  });

  it("captures console output and page errors as evidence", () => {
    const files = buildWorkspace({ specPath: "e2e/a.spec.ts", content: "// a" });
    const support = files.find((file) => file.path === "qa/fixture.ts");

    expect(support?.content).toContain('page.on("console"');
    expect(support?.content).toContain('page.on("pageerror"');
    expect(support?.content).toContain("console.json");
    expect(support?.content).toContain("recordConsole(page)");
    expect(support?.content).toContain("kind: \"pageerror\"");
  });

  it("carries the spec's nested path verbatim", () => {
    const files = buildWorkspace({
      specPath: "e2e/orders/create.spec.ts",
      content: "// a",
    });

    expect(files.map((file) => file.path)).toContain("e2e/orders/create.spec.ts");
  });

  it("captures visual evidence throughout the spec", () => {
    const files = buildWorkspace({ specPath: "e2e/a.spec.ts", content: "// a" });
    const support = files.find((file) => file.path === "qa/fixture.ts");

    expect(support?.content).toContain('saveShot(page, "before"');
    expect(support?.content).toContain('saveShot(page, "step"');
    expect(support?.content).toContain('failed ? "failure" : "after"');
    expect(support?.content).toContain("screenshots.json");
    expect(support?.content).toContain("page.screenshot");
    expect(support?.content).toContain('"click"');
    expect(support?.content).toContain('"goto"');
    expect(support?.content).toContain("const CAPTURE_SHOTS = true");
  });

  it("turns off screenshot capture when the spec is not a UI scenario", () => {
    const files = buildWorkspace({
      specPath: "e2e/a.spec.ts",
      content: "// a",
      captureScreenshots: false,
    });
    const support = files.find((file) => file.path === "qa/fixture.ts");

    expect(support?.content).toContain("const CAPTURE_SHOTS = false");
    expect(support?.content).toContain("if (!CAPTURE_SHOTS) return");
  });
});

describe("run report parsing", () => {
  const passedReport = {
    config: { projects: [{ name: "chromium", use: { browserName: "chromium" } }] },
    stats: { expected: 1, unexpected: 0, flaky: 0, skipped: 0, duration: 2_500 },
    suites: [
      {
        title: "Reserve Stock",
        specs: [
          {
            title: "Reserves stock",
            ok: true,
            tests: [
              {
                status: "expected",
                results: [{ status: "passed", duration: 120 }],
              },
            ],
          },
        ],
      },
    ],
  };

  it("reads Playwright's nested suites/specs/results shape", () => {
    const result = parseRunReport(passedReport);

    expect(result.tests).toHaveLength(1);
    expect(result.tests[0]!.state).toBe("passed");
    expect(result.tests[0]!.title).toBe("Reserves stock");
    expect(result.tests[0]!.fullTitle).toBe("Reserve Stock › Reserves stock");
    expect(result.browser).toBe("chromium");
    expect(result.durationMs).toBe(2_500);
    expect(result.missingTests).toBe(0);
  });

  it("maps failed, flaky and skipped statuses", () => {
    const result = parseRunReport({
      stats: { expected: 1, unexpected: 1, flaky: 1, skipped: 1, duration: 10 },
      suites: [
        {
          title: "Probe",
          specs: [
            {
              title: "fails",
              ok: false,
              tests: [
                {
                  status: "unexpected",
                  results: [
                    {
                      status: "failed",
                      duration: 27,
                      error: {
                        message: "expected 1 to equal 2",
                        stack: "at e2e/probe.spec.ts:2:46",
                      },
                    },
                  ],
                },
              ],
            },
            {
              title: "retried",
              ok: true,
              tests: [{ status: "flaky", results: [{ status: "passed", duration: 5 }] }],
            },
            {
              title: "skipped",
              ok: true,
              tests: [{ status: "skipped", results: [{ status: "skipped" }] }],
            },
          ],
        },
      ],
    });

    expect(result.tests.map((test) => test.state)).toEqual([
      "failed",
      "passed",
      "skipped",
    ]);
    expect(result.tests[0]!.errorMessage).toBe("expected 1 to equal 2");
    expect(result.tests[0]!.errorStack).toContain("probe.spec.ts:2:46");
    expect(result.tests[0]!.durationMs).toBe(27);
  });

  it("walks nested describe blocks", () => {
    const result = parseRunReport({
      suites: [
        {
          title: "Checkout",
          suites: [
            {
              title: "Payment",
              specs: [
                {
                  title: "pays",
                  tests: [{ status: "expected", results: [{ status: "passed" }] }],
                },
              ],
            },
          ],
        },
      ],
    });

    expect(result.tests[0]!.fullTitle).toBe("Checkout › Payment › pays");
  });

  it("yields no tests for an unrecognised shape, so the run cannot look green", () => {
    expect(parseRunReport(null).tests).toHaveLength(0);
    expect(parseRunReport({ nonsense: true }).tests).toHaveLength(0);
    expect(parseRunReport({}).tests).toHaveLength(0);
  });

  it("counts a report that itemises fewer tests than the runner declared", () => {
    const result = parseRunReport({
      stats: { expected: 5, unexpected: 0, flaky: 0, skipped: 0 },
      suites: [
        {
          title: "A",
          specs: [
            {
              title: "a",
              tests: [{ status: "expected", results: [{ status: "passed" }] }],
            },
          ],
        },
      ],
    });

    expect(result.missingTests).toBe(4);
  });

  it("attaches captured HTTP calls to the test that made them", () => {
    const calls = [
      {
        titlePath: ["Reserve Stock", "Reserves stock"],
        method: "POST",
        url: "https://x/v3/reserve-stock",
        status: 200,
        durationMs: 84,
        requestHeaders: { "content-type": "application/json" },
        responseHeaders: { "content-type": "application/json" },
        requestBody: '{"a":1}',
        responseBody: '{"success":true}',
        error: null,
      },
      {
        titlePath: ["Reserve Stock", "Other test"],
        method: "GET",
        url: "https://x/health",
        status: 500,
        durationMs: 4,
        requestBody: null,
        responseBody: null,
        error: null,
      },
    ];

    const result = parseRunReport(
      {
        suites: [
          {
            title: "Reserve Stock",
            specs: [
              { title: "Reserves stock", tests: [{ status: "expected" }] },
              { title: "Other test", tests: [{ status: "unexpected" }] },
            ],
          },
        ],
      },
      calls,
    );

    expect(result.tests[0]!.requests).toHaveLength(1);
    expect(result.tests[0]!.requests[0]!.url).toBe("https://x/v3/reserve-stock");
    expect(result.tests[0]!.requests[0]!.requestHeaders).toEqual({
      "content-type": "application/json",
    });
    expect(result.tests[0]!.requests[0]!.responseHeaders).toEqual({
      "content-type": "application/json",
    });
    expect("titlePath" in result.tests[0]!.requests[0]!).toBe(false);

    expect(result.tests[1]!.requests).toHaveLength(1);
    expect(result.tests[1]!.requests[0]!.status).toBe(500);
  });

  it("attaches console output and page errors to the test that produced them", () => {
    const result = parseRunReport(
      {
        suites: [
          { title: "Reserve Stock", specs: [{ title: "Reserves stock", tests: [{ status: "unexpected" }] }] },
        ],
      },
      [],
      [],
      [
        {
          kind: "console",
          level: "error",
          text: "request failed",
          location: "https://x/app.js:1:2",
          stack: null,
          at: "2026-01-01T00:00:00.000Z",
          titlePath: ["Reserve Stock", "Reserves stock"],
        },
        {
          kind: "pageerror",
          level: "error",
          text: "boom",
          location: null,
          stack: "at app.js:1:2",
          at: "2026-01-01T00:00:01.000Z",
          titlePath: ["Reserve Stock", "Other test"],
        },
      ],
    );

    expect(result.tests[0]!.console).toHaveLength(1);
    expect(result.tests[0]!.console?.[0]!.text).toBe("request failed");
    expect(result.tests[0]!.console?.[0]!.location).toBe("https://x/app.js:1:2");
    expect("titlePath" in result.tests[0]!.console![0]!).toBe(false);
  });

  it("finds Playwright trace attachments on failed results", () => {
    const result = parseRunReport({
      suites: [
        {
          title: "Reserve Stock",
          specs: [
            {
              title: "Reserves stock",
              tests: [
                {
                  status: "unexpected",
                  results: [
                    {
                      status: "failed",
                      startTime: "2026-01-01T00:00:00.000Z",
                      attachments: [
                        {
                          name: "trace",
                          contentType: "application/zip",
                          path: "test-results/reserves/trace.zip",
                        },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    });

    expect(result.traceAttachments).toHaveLength(1);
    expect(result.traceAttachments?.[0]).toMatchObject({
      title: "Reserves stock",
      titlePath: ["Reserve Stock", "Reserves stock"],
      fileName: "trace.zip",
      contentType: "application/zip",
      path: "test-results/reserves/trace.zip",
    });
  });

  it("parses screenshots and drops entries that carry no bytes", () => {
    const result = parseRunReport({ suites: [] }, [], [
      {
        phase: "step",
        command: "click",
        titlePath: ["A", "b"],
        contentType: "image/png",
        byteSize: 3,
        dataBase64: "AAAA",
        capturedAt: "2026-01-01T00:00:00.000Z",
      },
      { phase: "weird", dataBase64: "BBBB" },
      { phase: "step" },
      null,
    ]);

    expect(result.screenshots).toHaveLength(2);
    expect(result.screenshots[0]!.phase).toBe("step");
    expect(result.screenshots[0]!.titlePath).toEqual(["A", "b"]);
    expect(result.screenshots[1]!.phase).toBe("step");
    expect(result.screenshots[1]!.byteSize).toBe(3);
  });

  it("ignores a non-array screenshot payload", () => {
    expect(parseScreenshots(null)).toEqual([]);
    expect(parseScreenshots({ nope: true })).toEqual([]);
  });

  it("extracts the useful sentence from a config failure", () => {
    const output = `Error: Cannot find module '@playwright/test'
    at Module._resolveFilename (node:internal/modules/cjs/loader:1:1)`;

    expect(extractRunFailure(output)).toContain("Cannot find module");
    expect(extractRunFailure("nothing interesting here")).toBeNull();
  });
});

describe("runner helpers", () => {
  it("builds an --env argument", () => {
    expect(toEnvArgument({ a: "1", b: "2" })).toBe("a=1,b=2");
    expect(toEnvArgument({ a: "x,y" })).toBe('a="x,y"');
    expect(toEnvArgument({})).toBe("");
  });

  it("merges env layers with later ones winning", () => {
    expect(
      mergeEnv({ url: "a", token: "t1" }, { token: "t2" }, { token: "t3", tenant: "n" }),
    ).toEqual({ url: "a", token: "t3", tenant: "n" });
  });

  it("applies the shared precedence: flow > spec > suite", () => {
    expect(
      mergeEnvLayers({
        suite: { url: "suite", token: "suite-token", tenant: "suite-tenant" },
        spec: { token: "spec-token", tenant: "spec-tenant" },
        flow: { tenant: "flow-tenant" },
        run: { run_only: "yes" },
      }),
    ).toEqual({
      url: "suite",
      token: "spec-token",
      tenant: "flow-tenant",
      run_only: "yes",
    });
  });

  it("treats a missing layer as empty", () => {
    expect(mergeEnvLayers({})).toEqual({});
    expect(mergeEnvLayers({ spec: { a: "1" } })).toEqual({ a: "1" });
    expect(mergeEnvLayers({ spec: null, flow: { a: "2" } })).toEqual({ a: "2" });
  });

  it("keeps the tail when truncating output", () => {
    const long = `${"x".repeat(100)}TAIL`;
    const truncated = truncateOutput(long, 10);
    expect(truncated).toContain("TAIL");
    expect(truncated.length).toBeLessThan(long.length);
    expect(truncateOutput("short")).toBe("short");
  });
});

describe("suite store", () => {
  const db = createDatabase({
    url: TEST_DATABASE_URL,
    maxConnections: 2,
    connectionTimeoutSeconds: 2,
  });
  let available = false;

  const store = createSuiteStore(db);

  beforeAll(async () => {
    try {
      await migrate(db);
      available = true;
    } catch (error) {
      console.warn(`SKIP suite store tests: ${(error as Error).message}`);
    }
  });

  afterAll(async () => {
    await db.close({ timeout: 1 }).catch(() => undefined);
  });

  beforeEach(async () => {
    if (!available) return;
    await db`TRUNCATE run_tests, runs, spec_versions, specs, suites CASCADE`;
  });

  const itDb = (name: string, fn: () => Promise<void>) =>
    it(name, async () => {
      if (!available) {
        console.warn(`SKIP (no PostgreSQL at ${TEST_DATABASE_URL}): ${name}`);
        return;
      }
      await fn();
    });

  async function seed(): Promise<{ suiteId: string; specId: string }> {
    const suite = await store.createSuite(
      {
        key: "demo",
        name: "Demo",
        baseUrl: "https://demo.example.com",
        env: { url_demo: "https://demo.example.com" },
        browser: "chromium",
        specPattern: "e2e/**/*.spec.ts",
        description: null,
        metadata: {},
      },
      "tester",
    );

    const spec = await store.createSpec(
      {
        suiteId: suite.id,
        path: "e2e/reserveStock.spec.ts",
        name: "Reserve Stock",
        description: null,
        content: RESERVE_STOCK,
        env: { tenant_id: "t1" },
        metadata: {},
      },
      "tester",
    );

    return { suiteId: suite.id, specId: spec.id };
  }

  itDb("seeds a spec's first version", async () => {
    const { specId } = await seed();
    const spec = await getSpec(db, specId);

    expect(spec?.versions).toHaveLength(1);
    expect(spec?.versions[0]?.version).toBe(1);
    expect(spec?.checksum).toBe(checksumOf(RESERVE_STOCK));
    expect(spec?.stage).toBe("green");
  });

  itDb("stores the stage and snapshots it on each run", async () => {
    const { specId } = await seed();
    const created = await getSpec(db, specId);

    await store.replaceSpec(
      specId,
      {
        suiteId: created!.suiteId,
        path: created!.path,
        name: created!.name,
        description: created!.description,
        content: created!.content,
        env: created!.env,
        metadata: created!.metadata,
        stage: "red",
      },
      "tester",
    );

    const target = await store.getRunTarget(specId);
    expect(target?.specStage).toBe("red");

    const run = await store.recordRun({
      target: target!,
      triggeredBy: "tester",
      startedAt: new Date().toISOString(),
      finishedAt: new Date().toISOString(),
      result: {
        status: "failed",
        exitCode: 1,
        durationMs: 1,
        browser: "chromium",
        baseUrl: "https://demo.example.com",
        env: {},
        error: null,
        output: null,
        metadata: {},
        tests: [],
      },
    });

    expect(run.stage).toBe("red");
    expect(run.expectation).toBe("met");
  });

  itDb("bumps a version only when the source changes", async () => {
    const { suiteId, specId } = await seed();

    const base = {
      suiteId,
      path: "e2e/reserveStock.spec.ts",
      name: "Reserve Stock",
      description: null,
      env: {},
      metadata: {},
    };

    const renamed = await store.replaceSpec(
      specId,
      { ...base, name: "Renamed", content: RESERVE_STOCK },
      "tester",
    );
    expect(renamed?.versions).toHaveLength(1);
    expect(renamed?.name).toBe("Renamed");

    const edited = await store.replaceSpec(
      specId,
      { ...base, name: "Renamed", content: `${RESERVE_STOCK}\n// edited` },
      "tester",
    );
    expect(edited?.versions).toHaveLength(2);
    expect(edited?.versions[0]?.version).toBe(2);
  });

  itDb("records a run with per-test rows and derived counts", async () => {
    const { specId } = await seed();
    const target = await store.getRunTarget(specId);
    expect(target).not.toBeNull();

    const run = await store.recordRun({
      target: target!,
      triggeredBy: "user-1",
      startedAt: new Date().toISOString(),
      finishedAt: new Date().toISOString(),
      result: {
        status: "failed",
        exitCode: 1,
        durationMs: 1_500,
        browser: "chromium",
        baseUrl: "https://demo.example.com",
        env: { tenant_id: "t1" },
        error: null,
        output: "1 failing",
        metadata: { runner: "http" },
        screenshots: [
          {
            phase: "before",
            command: null,
            titlePath: ["Reserve Stock", "passes"],
            contentType: "image/png",
            width: 1280,
            height: 720,
            byteSize: 4,
            dataBase64: "cGFzcw==",
            capturedAt: "2026-01-01T00:00:00.000Z",
          },
          {
            phase: "failure",
            command: null,
            titlePath: ["Reserve Stock", "fails"],
            contentType: "image/png",
            width: 1280,
            height: 720,
            byteSize: 4,
            dataBase64: "ZmFpbA==",
            capturedAt: "2026-01-01T00:00:01.000Z",
          },
        ],
        tests: [
          {
            title: "passes",
            fullTitle: "Reserve Stock › passes",
            state: "passed",
            durationMs: 10,
            errorMessage: null,
            errorStack: null,
            requests: [],
          },
          {
            title: "fails",
            fullTitle: "Reserve Stock › fails",
            state: "failed",
            durationMs: 20,
            errorMessage: "expected 200",
            errorStack: "at spec.js:5",
            requests: [
              {
                method: "POST",
                url: "https://x/v3/reserve-stock",
                status: 500,
                durationMs: 12,
                requestHeaders: { authorization: "Bearer redacted" },
                responseHeaders: { "content-type": "application/json" },
                responseBody: '{"error":"boom"}',
              },
            ],
          },
        ],
      },
    });

    expect(run.status).toBe("failed");
    expect(run.totalTests).toBe(2);
    expect(run.passedTests).toBe(1);
    expect(run.failedTests).toBe(1);
    expect(run.failedTestName).toBe("fails");

    expect(run.tests).toHaveLength(2);
    expect(run.tests[1]!.requests[0]!.status).toBe(500);
    expect(run.tests[1]!.requests[0]!.requestHeaders).toEqual({
      authorization: "[REDACTED]",
    });
    expect(run.tests[1]!.requests[0]!.responseHeaders).toEqual({
      "content-type": "application/json",
    });
    expect(run.tests[1]!.requests[0]!.responseBody).toBe('{"error":"boom"}');

    expect(run.specName).toBe("Reserve Stock");
    expect(run.specPath).toBe("e2e/reserveStock.spec.ts");
    expect(run.suiteKey).toBe("demo");

    expect(run.screenshots).toHaveLength(2);
    expect(run.screenshots[0]!.phase).toBe("before");
    expect(run.screenshots[0]!.titlePath).toEqual(["Reserve Stock", "passes"]);
    expect(run.tests[0]!.screenshots).toHaveLength(1);
    expect(run.tests[1]!.screenshots[0]!.phase).toBe("failure");

    const shots = await db<{
      data: string | null;
      storage_path: string | null;
      sha256: string | null;
    }[]>`
      SELECT data, storage_path, sha256
      FROM run_screenshots
      WHERE run_id = ${run.id}
      ORDER BY ordinal
    `;
    expect(shots).toHaveLength(2);
    expect(shots[0]!.data).toBeNull();
    expect(shots[0]!.storage_path).toContain(shots[0]!.sha256 ?? "");
    expect(shots[0]!.storage_path).not.toBe(shots[1]!.storage_path);

    const bytes = await getRunScreenshot(
      db,
      run.id,
      run.tests[1]!.screenshots[0]!.id,
    );
    expect(bytes?.contentType).toBe("image/png");
    expect(bytes?.dataBase64).toBe("ZmFpbA==");
  });

  itDb("strips NUL bytes from captured evidence", async () => {
    const { specId } = await seed();
    const target = await store.getRunTarget(specId);

    const run = await store.recordRun({
      target: target!,
      triggeredBy: null,
      startedAt: new Date().toISOString(),
      finishedAt: new Date().toISOString(),
      result: {
        status: "failed",
        exitCode: 1,
        durationMs: 10,
        browser: "chromium",
        baseUrl: null,
        env: { tenant_id: "t\u00001" },
        error: "boom\u0000",
        output: "log\u0000line",
        metadata: { note: "a\u0000b" },
        tests: [
          {
            title: "fails\u0000",
            fullTitle: "fails\u0000",
            state: "failed",
            durationMs: 10,
            errorMessage: "bad\u0000",
            errorStack: null,
            requests: [
              {
                method: "POST",
                url: "https://x/v3/reserve-stock",
                status: 500,
                durationMs: 5,
                responseBody: '{"error":"bo\u0000om"}',
              },
            ],
          },
        ],
      },
    });

    expect(run.status).toBe("failed");
    expect(run.error).toBe("boom");
    expect(run.output).toBe("logline");
    expect(run.env.tenant_id).toBe("t1");
    expect(run.metadata).toEqual({ note: "ab", specSurface: "custom" });
    expect(run.failedTestName).toBe("fails");
    expect(run.tests[0]!.requests[0]!.responseBody).toBe('{"error":"boom"}');
  });

  itDb("keeps a run readable after its spec is deleted", async () => {
    const { specId } = await seed();
    const target = await store.getRunTarget(specId);

    const run = await store.recordRun({
      target: target!,
      triggeredBy: null,
      startedAt: new Date().toISOString(),
      finishedAt: new Date().toISOString(),
      result: {
        status: "passed",
        exitCode: 0,
        durationMs: 100,
        browser: "chromium",
        baseUrl: null,
        env: {},
        error: null,
        output: null,
        metadata: {},
        tests: [
          {
            title: "a",
            fullTitle: "a",
            state: "passed",
            durationMs: 1,
            errorMessage: null,
            errorStack: null,
            requests: [],
          },
        ],
      },
    });

    await store.deleteSpec(specId);

    const reloaded = await getRun(db, run.id);
    expect(reloaded).not.toBeNull();
    expect(reloaded?.specId).toBeNull();
    expect(reloaded?.specName).toBe("Reserve Stock");
    expect(reloaded?.tests).toHaveLength(1);
  });

  itDb("orders runs newest first and summarises per spec", async () => {
    const { specId } = await seed();
    const target = await store.getRunTarget(specId);

    for (const status of ["passed", "failed"] as const) {
      await store.recordRun({
        target: target!,
        triggeredBy: null,
        startedAt: new Date().toISOString(),
        finishedAt: new Date().toISOString(),
        result: {
          status,
          exitCode: status === "passed" ? 0 : 1,
          durationMs: 10,
          browser: null,
          baseUrl: null,
          env: {},
          error: null,
          output: null,
          metadata: {},
          tests: [
            {
              title: "a",
              fullTitle: "a",
              state: status === "passed" ? "passed" : "failed",
              durationMs: 1,
              errorMessage: null,
              errorStack: null,
              requests: [],
            },
          ],
        },
      });
    }

    const runs = await store.listRuns({ specId });
    expect(runs).toHaveLength(2);

    const summaries = await runSummariesForSpecs(db, [specId]);
    expect(summaries.get(specId)?.total).toBe(2);
    expect(summaries.get(specId)?.passed).toBe(1);
    expect(summaries.get(specId)?.failed).toBe(1);

    const latest = await store.latestRuns([specId]);
    expect(latest.get(specId)).toBeDefined();

    const specs = await listSpecs(db, { suiteId: target!.suiteId });
    expect(specs).toHaveLength(1);
    expect(specs[0]?.lastStatus).toBeDefined();
  });

  itDb("finds a suite by key as well as by id", async () => {
    const { suiteId } = await seed();

    expect((await store.getSuite(suiteId))?.key).toBe("demo");
    expect((await store.getSuite("demo"))?.id).toBe(suiteId);
    expect(await store.getSuite("nope")).toBeNull();
  });

  itDb("stores a base URL per environment", async () => {
    const suite = await store.createSuite(
      {
        key: "demo",
        name: "Demo",
        baseUrl: "https://dev.example.com",
        baseUrlByEnvironment: {
          staging: "https://staging.example.com",
          prod: "https://example.com",
        },
        env: {},
        browser: null,
        specPattern: "e2e/**/*.spec.ts",
        description: null,
        metadata: {},
      },
      "tester",
    );

    expect(suite.baseUrlByEnvironment).toEqual({
      staging: "https://staging.example.com",
      prod: "https://example.com",
    });

    const target = await store.getRunTarget(
      (await store.createSpec(
        {
          suiteId: suite.id,
          path: "e2e/baseUrl.spec.ts",
          name: "Base URL",
          description: null,
          content: RESERVE_STOCK,
          env: {},
          metadata: {},
        },
        "tester",
      )).id,
    );

    expect(target?.suiteBaseUrlByEnvironment).toEqual({
      staging: "https://staging.example.com",
      prod: "https://example.com",
    });
  });

  itDb("encrypts secret env at rest, masks reads and preserves masked edits", async () => {
    const suite = await store.createSuite(
      {
        key: "secret-demo",
        name: "Secret Demo",
        baseUrl: "https://dev.example.com",
        env: { tenant_id: "t1", API_TOKEN: "suite-secret" },
        envByEnvironment: { staging: { API_TOKEN: "staging-secret" } },
        browser: null,
        specPattern: "e2e/**/*.spec.ts",
        description: null,
        metadata: {},
      },
      "tester",
    );

    expect(suite.env).toEqual({
      tenant_id: "t1",
      API_TOKEN: "[REDACTED]",
    });
    expect(suite.envByEnvironment.staging?.API_TOKEN).toBe("[REDACTED]");

    const rawSuite = await db<{ env: unknown; env_by_environment: unknown }[]>`
      SELECT env, env_by_environment FROM suites WHERE node_id = ${suite.id}
    `;
    expect(JSON.stringify(rawSuite[0])).not.toContain("suite-secret");
    expect(JSON.stringify(rawSuite[0])).not.toContain("staging-secret");
    expect(JSON.stringify(rawSuite[0])).toContain('"secret":true');

    const spec = await store.createSpec(
      {
        suiteId: suite.id,
        path: "e2e/secret.spec.ts",
        name: "Secret",
        description: null,
        content: RESERVE_STOCK,
        env: { API_TOKEN: "spec-secret" },
        metadata: {},
      },
      "tester",
    );
    expect(spec.env.API_TOKEN).toBe("[REDACTED]");
    const rawSpec = await db<{ env: unknown }[]>`
      SELECT env FROM specs WHERE node_id = ${spec.id}
    `;
    expect(JSON.stringify(rawSpec[0])).not.toContain("spec-secret");

    const updated = await store.replaceSuite(
      suite.id,
      {
        key: "secret-demo",
        name: "Secret Demo 2",
        baseUrl: "https://dev.example.com",
        env: { tenant_id: "t2", API_TOKEN: suite.env.API_TOKEN! },
        envByEnvironment: { staging: { API_TOKEN: "[REDACTED]" } },
        browser: null,
        specPattern: "e2e/**/*.spec.ts",
        description: null,
        metadata: {},
      },
      "tester",
    );
    expect(updated?.env.tenant_id).toBe("t2");
    expect(updated?.env.API_TOKEN).toBe("[REDACTED]");

    const target = await store.getRunTarget(spec.id);
    expect(target?.suiteEnv.API_TOKEN).toBe("suite-secret");
    expect(target?.suiteEnvByEnvironment.staging?.API_TOKEN).toBe("staging-secret");
    expect(target?.specEnv.API_TOKEN).toBe("spec-secret");

    const run = await store.recordRun({
      target: target!,
      triggeredBy: "tester",
      startedAt: new Date().toISOString(),
      finishedAt: new Date().toISOString(),
      redact: false,
      result: {
        status: "passed",
        exitCode: 0,
        durationMs: 1,
        browser: null,
        baseUrl: null,
        env: { tenant_id: "t1", API_TOKEN: "run-secret" },
        error: null,
        output: null,
        metadata: {},
        tests: [],
      },
    });
    expect(run.env.API_TOKEN).toBe("[REDACTED]");
    const rawRun = await db<{ env: unknown }[]>`
      SELECT env FROM runs WHERE node_id = ${run.id}
    `;
    expect(JSON.stringify(rawRun[0])).not.toContain("run-secret");
  });
});

describe("run service", () => {
  const target = {
    specId: "s1",
    specName: "Reserve Stock",
    specPath: "e2e/reserveStock.spec.ts",
    specContent: RESERVE_STOCK,
    specEnv: { tenant_id: "spec" },
    suiteId: "p1",
    suiteKey: "demo",
    suiteBaseUrl: "https://demo.example.com",
    suiteBaseUrlByEnvironment: {},
    suiteBrowser: "chromium",
    suiteEnv: { url_demo: "https://demo.example.com" },
  };

  function stubStore(overrides: Record<string, unknown> = {}) {
    return {
      getRunTarget: mock(async () => target),
      recordRun: mock(async (input: { result: { status: string } }) => ({
        id: "r1",
        status: input.result.status,
      })),
      ...overrides,
    } as never;
  }

  it("records unavailable when no runner is configured", async () => {
    const store = stubStore();
    const service = createRunService({ store, runner: null, timeoutMs: 1000 });

    const run = await service.run({ specId: "s1", triggeredBy: "user-1" });

    expect(run).not.toBeNull();
    expect((run as unknown as { status: string }).status).toBe("unavailable");
    expect(service.runnerKind).toBe("none");
  });

  it("passes the merged env and the spec to the runner", async () => {
    const runner = stubRunner();
    const service = createRunService({
      store: stubStore(),
      runner,
      timeoutMs: 1000,
    });

    await service.run({
      specId: "s1",
      env: { tenant_id: "run", location: "LOC01" },
      triggeredBy: "user-1",
    });

    expect(runner.calls).toHaveLength(1);

    const request = runner.calls[0]!;
    expect(request.env).toEqual({
      url_demo: "https://demo.example.com",
      tenant_id: "run",
      location: "LOC01",
      BASE_URL: "https://demo.example.com",
    });

    expect(request.spec).toBe("e2e/reserveStock.spec.ts");
    expect(request.files.map((file) => file.path)).toContain(
      "e2e/reserveStock.spec.ts",
    );
    expect(request.files.map((file) => file.path)).toContain("playwright.config.js");
    expect(request.files.map((file) => file.path)).toContain("qa/fixture.ts");
  });

  it("lets a spec env override BASE_URL with the suite base URL as default", async () => {
    const runner = stubRunner();
    const service = createRunService({
      store: stubStore({
        getRunTarget: mock(async () => ({
          ...target,
          specEnv: { BASE_URL: "https://spec.example.com" },
        })),
      }),
      runner,
      timeoutMs: 1000,
    });

    await service.run({ specId: "s1", triggeredBy: null });

    expect(runner.calls[0]!.env.BASE_URL).toBe("https://spec.example.com");
  });

  it("applies the selected environment's overrides for the suite and spec", async () => {
    const runner = stubRunner();
    const service = createRunService({
      store: stubStore({
        getRunTarget: mock(async () => ({
          ...target,
          suiteEnv: { tenant_id: "suite", url_demo: "https://dev.example.com" },
          suiteEnvByEnvironment: {
            staging: { url_demo: "https://staging.example.com" },
          },
          specEnv: { tenant_id: "spec" },
          specEnvByEnvironment: {
            staging: { tenant_id: "spec-staging" },
          },
        })),
      }),
      runner,
      timeoutMs: 1000,
    });

    await service.run({
      specId: "s1",
      environment: "staging",
      triggeredBy: null,
    });

    expect(runner.calls[0]!.env).toMatchObject({
      url_demo: "https://staging.example.com",
      tenant_id: "spec-staging",
      BASE_URL: "https://demo.example.com",
    });
  });

  it("uses the suite base URL for the selected environment", async () => {
    const runner = stubRunner();
    const service = createRunService({
      store: stubStore({
        getRunTarget: mock(async () => ({
          ...target,
          suiteBaseUrlByEnvironment: {
            staging: "https://staging.example.com",
            prod: "https://example.com",
          },
        })),
      }),
      runner,
      timeoutMs: 1000,
    });

    await service.run({
      specId: "s1",
      environment: "staging",
      triggeredBy: null,
    });

    expect(runner.calls[0]!.baseUrl).toBe("https://staging.example.com");
    expect(runner.calls[0]!.env.BASE_URL).toBe("https://staging.example.com");
  });

  it("falls back to the shared suite base URL for an environment without one", async () => {
    const runner = stubRunner();
    const service = createRunService({
      store: stubStore({
        getRunTarget: mock(async () => ({
          ...target,
          suiteBaseUrlByEnvironment: {
            staging: "https://staging.example.com",
          },
        })),
      }),
      runner,
      timeoutMs: 1000,
    });

    await service.run({
      specId: "s1",
      environment: "prod",
      triggeredBy: null,
    });

    expect(runner.calls[0]!.baseUrl).toBe("https://demo.example.com");
  });

  it("snapshots the environment on the recorded run", async () => {
    const recorded: unknown[] = [];
    const recordRun = mock(async (input: unknown) => {
      recorded.push(input);
      return { id: "r1", status: "unavailable" };
    });
    const service = createRunService({
      store: stubStore({ recordRun }),
      runner: null,
      timeoutMs: 1000,
    });

    await service.run({
      specId: "s1",
      environment: "prod",
      triggeredBy: null,
    });

    expect(recorded[0]).toMatchObject({ environment: "prod" });
  });

  it("publishes a run's base URL override under BASE_URL", async () => {
    const runner = stubRunner();
    const service = createRunService({
      store: stubStore(),
      runner,
      timeoutMs: 1000,
    });

    await service.run({
      specId: "s1",
      baseUrl: "https://run.example.com",
      triggeredBy: null,
    });

    const request = runner.calls[0]!;
    expect(request.baseUrl).toBe("https://run.example.com");
    expect(request.env.BASE_URL).toBe("https://run.example.com");
  });

  it("joins an in-flight run for the same spec instead of starting another", async () => {
    let resolve!: () => void;
    const gate = new Promise<void>((done) => {
      resolve = done;
    });

    const runner: Runner = {
      kind: "http",
      async execute(request) {
        await gate;
        return stubRunner().execute(request);
      },
    };

    const service = createRunService({
      store: stubStore(),
      runner,
      timeoutMs: 1000,
    });

    const first = service.run({ specId: "s1", triggeredBy: "user-1" });
    const second = service.run({ specId: "s1", triggeredBy: "user-2" });

    expect(service.running("s1")).toBe(true);
    resolve();

    const [a, b] = await Promise.all([first, second]);
    expect(a).toBe(b);
    expect(service.running("s1")).toBe(false);
  });

  it("returns null for an unknown spec", async () => {
    const service = createRunService({
      store: stubStore({ getRunTarget: mock(async () => null) }),
      runner: stubRunner(),
      timeoutMs: 1000,
    });

    expect(await service.run({ specId: "missing", triggeredBy: null })).toBeNull();
  });

  it("errors a run that produced no tests", async () => {
    const runner = stubRunner({
      report: { tests: [], missingTests: 0, browser: null, durationMs: null, screenshots: [] },
    });
    const store = stubStore();
    const service = createRunService({ store, runner, timeoutMs: 1000 });

    await service.run({ specId: "s1", triggeredBy: null });

    const recorded = (store as unknown as { recordRun: { mock: { calls: unknown[][] } } })
      .recordRun.mock.calls[0]?.[0] as { result: { status: string } };

    expect(recorded.result.status).toBe("errored");
  });

  it("marks a timed-out run errored", async () => {
    const runner = stubRunner({
      timedOut: true,
      exitCode: null,
      error: "killed after 1s",
      report: { tests: [], missingTests: 0, browser: null, durationMs: null, screenshots: [] },
    });
    const store = stubStore();
    const service = createRunService({ store, runner, timeoutMs: 1000 });

    await service.run({ specId: "s1", triggeredBy: null });

    const recorded = (store as unknown as { recordRun: { mock: { calls: unknown[][] } } })
      .recordRun.mock.calls[0]?.[0] as { result: { status: string } };

    expect(recorded.result.status).toBe("errored");
  });

  it("stops the in-flight run and records cancelled", async () => {
    let release!: () => void;
    const gate = new Promise<void>((done) => {
      release = done;
    });
    const inner = stubRunner({
      cancelled: true,
      exitCode: null,
      output: "",
      report: { tests: [], missingTests: 0, browser: null, durationMs: null, screenshots: [] },
    });
    const cancelledRunIds: string[] = [];
    const seenRunIds: string[] = [];

    const runner: Runner = {
      kind: "http",
      async execute(request) {
        seenRunIds.push(request.runId);
        await gate;
        return inner.execute(request);
      },
      async cancel(runId) {
        cancelledRunIds.push(runId);
        release();
        return true;
      },
    };

    const store = stubStore();
    const service = createRunService({ store, runner, timeoutMs: 1000 });

    const running = service.run({ specId: "s1", triggeredBy: null });
    while (seenRunIds.length === 0) {
      await Bun.sleep(0);
    }
    expect(seenRunIds[0]!.length).toBeGreaterThan(0);
    expect(await service.cancel("s1")).toBe(true);
    expect(cancelledRunIds[0]).toBe(seenRunIds[0]);

    const run = await running;
    expect((run as unknown as { status: string }).status).toBe("cancelled");

    const recorded = (store as unknown as { recordRun: { mock: { calls: unknown[][] } } })
      .recordRun.mock.calls[0]?.[0] as {
      result: { status: string; metadata: { cancelled: boolean } };
    };
    expect(recorded.result.status).toBe("cancelled");
    expect(recorded.result.metadata.cancelled).toBe(true);
  });

  it("reports false when cancelling a spec that is not running", async () => {
    const service = createRunService({
      store: stubStore(),
      runner: stubRunner(),
      timeoutMs: 1000,
    });

    expect(await service.cancel("s1")).toBe(false);
  });
});

describe("suite routes", () => {
  const verifyToken: VerifyToken = mock(async () => ({
    subject: "user-1",
    groups: ["nyawit-admins"],
    claims: {},
  }));

  const nonMember: VerifyToken = mock(async () => ({
    subject: "user-2",
    groups: ["other"],
    claims: {},
  }));

  const suite = {
    id: "p1",
    key: "demo",
    name: "Demo",
    baseUrl: "https://demo.example.com",
    env: {},
    browser: "chromium",
    specPattern: "e2e/**/*.spec.ts",
    description: null,
    metadata: {},
    specCount: 1,
    createdAt: null,
    updatedAt: null,
  };

  const spec = {
    id: "s1",
    suiteId: "p1",
    suiteKey: "demo",
    path: "e2e/reserveStock.spec.ts",
    name: "Reserve Stock",
    description: null,
    sizeBytes: 100,
    checksum: "abc",
    lastStatus: null,
    lastRunAt: null,
    createdAt: null,
    updatedAt: null,
    content: RESERVE_STOCK,
    env: {},
    metadata: {},
    versions: [],
    createdBy: null,
    updatedBy: null,
  };

  function stubStore(overrides: Record<string, unknown> = {}) {
    return {
      listSuites: mock(async () => [suite]),
      getSuite: mock(async (id: string) => (id === "p1" ? suite : null)),
      createSuite: mock(async () => suite),
      replaceSuite: mock(async () => suite),
      deleteSuite: mock(async () => true),
      listSpecs: mock(async () => [spec]),
      getSpec: mock(async (id: string) => (id === "s1" ? spec : null)),
      getSpecVersion: mock(async () => null),
      createSpec: mock(async () => spec),
      replaceSpec: mock(async () => spec),
      deleteSpec: mock(async () => true),
      getRunTarget: mock(async () => null),
      listRuns: mock(async () => []),
      getRun: mock(async () => null),
      getRunScreenshot: mock(async () => null),
      recordRun: mock(async () => ({})),
      createQueuedRun: mock(async () => ({})),
      updateRunProgress: mock(async () => true),
      deleteRun: mock(async () => true),
      runSummaries: mock(async () => new Map()),
      latestRuns: mock(async () => new Map()),
      ...overrides,
    } as never;
  }

  function appWith(store: unknown, runner: unknown, token: VerifyToken = verifyToken) {
    const app = new Hono<AppBindings>();
    app.route(
      "/",
      suiteRoutes(token, store as never, runner as never, ["nyawit-admins"]),
    );
    return app;
  }

  const auth = { authorization: "Bearer test" };

  function stubService(run: unknown = { id: "r1", status: "passed" }) {
    return {
      runnerKind: "http",
      liveViewUrl: "http://localhost:6080/vnc.html?autoconnect=true",
      running: () => false,
      run: mock(async () => run),
      cancel: mock(async () => true),
    };
  }

  it("requires a bearer token", async () => {
    const app = appWith(stubStore(), stubService());
    const response = await app.request("/suites");
    expect(response.status).toBe(401);
  });

  it("refuses a non-member", async () => {
    const app = appWith(stubStore(), stubService(), nonMember);
    const response = await app.request("/suites", { headers: auth });
    expect(response.status).toBe(403);
  });

  it("serves the catalogue", async () => {
    const app = appWith(stubStore(), stubService());
    const response = await app.request("/catalog", { headers: auth });

    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      statuses: { value: string }[];
      browsers: { value: string }[];
      stages: { value: string; label: string }[];
    };

    expect(body.statuses.map((entry) => entry.value)).toContain("unavailable");
    expect(body.browsers.map((entry) => entry.value)).toContain("chromium");
    expect(body.stages.map((entry) => entry.value)).toEqual([
      "red",
      "green",
      "refactor",
    ]);
  });

  it("reports whether a runner is configured", async () => {
    const app = appWith(stubStore(), stubService());
    const response = await app.request("/runner/status", { headers: auth });

    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      runnerConfigured: boolean;
      runnerKind: string;
      liveViewUrl: string | null;
    };
    expect(body.runnerConfigured).toBe(true);
    expect(body.runnerKind).toBe("http");
    expect(body.liveViewUrl).toContain("vnc.html");
  });

  it("404s an unknown suite and a spec", async () => {
    const app = appWith(stubStore(), stubService());

    expect((await app.request("/suites/nope", { headers: auth })).status).toBe(404);
    expect((await app.request("/specs/nope", { headers: auth })).status).toBe(404);
  });

  it("returns a suite with its specs", async () => {
    const app = appWith(stubStore(), stubService());
    const response = await app.request("/suites/p1", { headers: auth });

    expect(response.status).toBe(200);
    const body = (await response.json()) as { suite: { id: string }; specs: unknown[] };
    expect(body.suite.id).toBe("p1");
    expect(body.specs).toHaveLength(1);
  });

  it("masks secret env values in suite responses", async () => {
    const secretSuite = {
      ...suite,
      env: { tenant_id: "t1", API_TOKEN: "super-secret" },
    };
    const app = appWith(
      stubStore({ getSuite: mock(async () => secretSuite) }),
      stubService(),
    );
    const response = await app.request("/suites/p1", { headers: auth });

    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      suite: { env: Record<string, string> };
    };
    expect(body.suite.env).toEqual({
      tenant_id: "t1",
      API_TOKEN: "[REDACTED]",
    });
    expect(JSON.stringify(body)).not.toContain("super-secret");
  });

  it("422s a suite whose key is not a slug", async () => {
    const app = appWith(stubStore(), stubService());
    const response = await app.request("/suites", {
      method: "POST",
      headers: { ...auth, "content-type": "application/json" },
      body: JSON.stringify({ key: "--", name: "Bad" }),
    });

    expect(response.status).toBe(422);
  });

  it("422s a spec with an unsafe path", async () => {
    const app = appWith(stubStore(), stubService());
    const response = await app.request("/specs", {
      method: "POST",
      headers: { ...auth, "content-type": "application/json" },
      body: JSON.stringify({ suiteId: "p1", path: "../../x.spec.ts", content: "a" }),
    });

    expect(response.status).toBe(422);
  });

  it("422s a spec that names an unknown suite", async () => {
    const store = stubStore({ getSuite: mock(async () => null) });
    const app = appWith(store, stubService());

    const response = await app.request("/specs", {
      method: "POST",
      headers: { ...auth, "content-type": "application/json" },
      body: JSON.stringify({
        suiteId: "missing",
        path: "e2e/a.spec.ts",
        content: "// a",
      }),
    });

    expect(response.status).toBe(422);
    expect((store as unknown as { createSpec: { mock: { calls: unknown[] } } }).createSpec.mock.calls)
      .toHaveLength(0);
  });

  it("runs a spec and answers 201 with the recorded run", async () => {
    const service = stubService({ id: "r1", status: "unavailable" });
    const app = appWith(stubStore(), service);

    const response = await app.request("/specs/s1/run", {
      method: "POST",
      headers: auth,
    });

    expect(response.status).toBe(201);
    expect(service.run).toHaveBeenCalled();
  });

  it("cancels the in-flight run for a spec", async () => {
    const service = stubService();
    const app = appWith(stubStore(), service);

    const response = await app.request("/specs/s1/cancel", {
      method: "POST",
      headers: auth,
    });

    expect(response.status).toBe(200);
    expect(service.cancel).toHaveBeenCalledWith("s1");
    expect((await response.json()) as { ok: boolean; cancelled: boolean }).toEqual({
      ok: true,
      cancelled: true,
    });
  });

  it("404s a run of an unknown spec", async () => {
    const app = appWith(stubStore(), stubService(null));

    const response = await app.request("/specs/missing/run", {
      method: "POST",
      headers: auth,
    });

    expect(response.status).toBe(404);
  });

  it("lists runs with a summary", async () => {
    const store = stubStore({
      listRuns: mock(async () => [
        { status: "passed" },
        { status: "failed" },
      ]),
    });
    const app = appWith(store, stubService());

    const response = await app.request("/runs", { headers: auth });

    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      summary: { total: number; passed: number; failed: number };
    };
    expect(body.summary.total).toBe(2);
    expect(body.summary.failed).toBe(1);
  });

  it("serves a screenshot's bytes and 404s an unknown one", async () => {
    const getRunScreenshot = mock(async (runId: string, shotId: string) =>
      runId === "r1" && shotId === "shot1"
        ? { contentType: "image/png", dataBase64: "cGl4ZWw=" }
        : null,
    );
    const app = appWith(stubStore({ getRunScreenshot }), stubService());

    const found = await app.request("/runs/r1/screenshots/shot1", {
      headers: auth,
    });
    expect(found.status).toBe(200);
    expect(found.headers.get("content-type")).toBe("image/png");
    expect(await found.text()).toBe("pixel");

    const missing = await app.request("/runs/r1/screenshots/missing", {
      headers: auth,
    });
    expect(missing.status).toBe(404);
  });

  it("resolves a ?suite= filter given as a key", async () => {
    const listRuns = mock(async () => []);
    const getSuite = mock(async (id: string) =>
      id === "p1" || id === "demo" ? suite : null,
    );
    const app = appWith(stubStore({ listRuns, getSuite }), stubService());

    await app.request("/runs?suite=demo", { headers: auth });

    expect(listRuns).toHaveBeenCalledWith(
      expect.objectContaining({ suiteId: "p1" }),
    );
  });
});
