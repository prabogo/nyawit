import { describe, expect, it } from "bun:test";

import {
  BROWSER_OPTIONS,
  describeIssues,
  quarantineSchema,
  runSchema,
  specSchema,
  specUpdateSchema,
  suiteSchema,
  suiteUpdateSchema,
  toSpecInput,
  toSuiteInput,
  runnerVersion,
} from "../src/lib/suite-validation";
import {
  BROWSERS,
  RUN_STATUSES,
  RUN_STATUS_LABELS,
  RUN_STATUS_TONES,
  RUN_SCREENSHOT_PHASES,
  RUN_SCREENSHOT_PHASE_LABELS,
  RUN_TEST_STATES,
  asRunTestState,
  defaultSpecName,
  emptyRunSummary,
  isRunStatus,
  isSafeSpecPath,
  isTerminalRun,
  normaliseSpecPath,
  resolveRunOutcome,
  specFileName,
  specPathFromName,
  summariseRuns,
  toPascalCase,
  type Run,
} from "../src/lib/suite-model";
import {
  SIGNOFF_DECISIONS,
  SIGNOFF_DECISION_LABELS,
  SIGNOFF_DECISION_TONES,
  isSignoffDecision,
} from "../src/lib/signoff-model";
import { signoffSchema } from "../src/lib/signoff-validation";
import {
  evaluateSignoffPolicy,
  signoffTargetKey,
  validateSignoff,
} from "../src/lib/signoff-policy";

function makeRun(overrides: Partial<Run> = {}): Run {
  return {
    id: "run-1",
    specId: "spec-1",
    specName: "Reserve Stock",
    specPath: "e2e/reserveStock.spec.ts",
    suiteId: "suite-1",
    suiteKey: "demo",
    status: "passed",
    stage: "green",
    environment: "dev",
    expectation: "met",
    browser: "chromium",
    totalTests: 1,
    passedTests: 1,
    failedTests: 0,
    pendingTests: 0,
    durationMs: 100,
    failedTestName: null,
    triggeredBy: "tester",
    startedAt: "2026-01-01T00:00:00.000Z",
    finishedAt: "2026-01-01T00:00:01.000Z",
    createdAt: "2026-01-01T00:00:01.000Z",
    specVersion: 1,
    playwrightVersion: "1.50.1",
    evidenceDigest: "abcdef0123456789abcdef0123456789",
    evidenceSignature: "run-signature",
    evidenceKeyId: "key-1",
    evidenceFrozenAt: "2026-01-01T00:00:02.000Z",
    baseUrl: "https://demo.example.com",
    env: {},
    exitCode: 0,
    error: null,
    output: null,
    metadata: {},
    screenshots: [],
    traces: [],
    tests: [],
    ...overrides,
  };
}

describe("suite model coverage", () => {
  it("recognises statuses, terminal states and test states", () => {
    expect(isTerminalRun("passed")).toBe(true);
    expect(isTerminalRun("failed")).toBe(true);
    expect(isTerminalRun("queued")).toBe(false);
    expect(isTerminalRun("running")).toBe(false);
    expect(isRunStatus("running")).toBe(true);
    expect(isRunStatus("nope")).toBe(false);
    expect(asRunTestState("passed")).toBe("passed");
    expect(asRunTestState("failed")).toBe("failed");
    expect(asRunTestState("pending")).toBe("pending");
    expect(asRunTestState("skipped")).toBe("skipped");
    expect(asRunTestState("bogus")).toBe("skipped");
    expect(asRunTestState(42)).toBe("skipped");
    expect(RUN_STATUSES).toContain("unavailable");
    expect(RUN_STATUS_LABELS.unavailable).toBe("No runner");
    expect(RUN_STATUS_TONES.unavailable).toBe("muted");
    expect(RUN_TEST_STATES).toEqual(["passed", "failed", "pending", "skipped"]);
    expect(RUN_SCREENSHOT_PHASES).toEqual(["before", "step", "after", "failure"]);
    expect(RUN_SCREENSHOT_PHASE_LABELS.failure).toBe("Failure");
    expect(BROWSERS).toEqual(["chromium", "firefox", "webkit"]);
  });

  it("normalises paths and names", () => {
    expect(normaliseSpecPath("  ./tests//e2e\\a.spec.ts ")).toBe("e2e/a.spec.ts");
    expect(isSafeSpecPath("e2e/a.spec.ts")).toBe(true);
    expect(isSafeSpecPath("")).toBe(false);
    expect(isSafeSpecPath("e2e/../a.spec.ts")).toBe(false);
    expect(isSafeSpecPath(`${"a".repeat(201)}.spec.ts`)).toBe(false);
    expect(isSafeSpecPath("e2e/with space.spec.ts")).toBe(false);
    expect(isSafeSpecPath("e2e/not-a-spec.ts")).toBe(false);
    expect(specFileName("e2e/a.spec.ts")).toBe("a.spec.ts");
    expect(specFileName("root")).toBe("root");
    expect(defaultSpecName("e2e/ReserveStock.spec.ts")).toBe("ReserveStock");
    expect(toPascalCase("reserve-stock v2")).toBe("ReserveStockV2");
    expect(specPathFromName("reserve stock")).toBe("e2e/ReserveStock.spec.ts");
  });

  it("summarises runs and resolves outcomes", () => {
    const empty = emptyRunSummary();
    expect(empty.total).toBe(0);
    expect(empty.latestStatus).toBeNull();
    const summary = summariseRuns([
      { status: "passed" },
      { status: "failed" },
      { status: "errored" },
      { status: "unavailable" },
      { status: "cancelled" },
      { status: "running" },
      { status: "queued" },
    ]);
    expect(summary).toEqual({
      total: 7,
      passed: 1,
      failed: 1,
      errored: 1,
      running: 2,
      unavailable: 1,
      cancelled: 1,
      latestStatus: "passed",
    });
    expect(summariseRuns([]).latestStatus).toBeNull();
    expect(
      resolveRunOutcome({ exitCode: 0, failedTests: 0, totalTests: 1, timedOut: true }),
    ).toBe("errored");
    expect(
      resolveRunOutcome({ exitCode: 1, failedTests: 1, totalTests: 1, timedOut: false }),
    ).toBe("failed");
    expect(
      resolveRunOutcome({ exitCode: 0, failedTests: 0, totalTests: 1, timedOut: false }),
    ).toBe("passed");
    expect(
      resolveRunOutcome({ exitCode: 0, failedTests: 0, totalTests: 0, timedOut: false }),
    ).toBe("errored");
    expect(
      resolveRunOutcome({ exitCode: 1, failedTests: 0, totalTests: 1, timedOut: false }),
    ).toBe("errored");
    expect(
      resolveRunOutcome({ exitCode: null, failedTests: 0, totalTests: 1, timedOut: false }),
    ).toBe("errored");
  });
});

describe("suite validation coverage", () => {
  it("parses suites, transforms keys and filters empty per-environment URLs", () => {
    const parsed = suiteSchema.parse({
      key: "  My Suite!  ",
      name: "  My Suite  ",
      baseUrl: "  https://demo.example.com  ",
      baseUrlByEnvironment: {
        dev: "  https://dev.example.com  ",
        empty: "   ",
      },
      env: { retries: 2, verbose: true },
      envByEnvironment: { staging: { retries: "3" } },
      browser: "chromium",
      specPattern: "e2e/**/*.spec.ts",
      description: "  ",
      metadata: { tag: "v1" },
    });
    expect(parsed.key).toBe("my-suite-");
    expect(parsed.name).toBe("My Suite");
    expect(parsed.baseUrl).toBe("https://demo.example.com");
    expect(parsed.baseUrlByEnvironment).toEqual({ dev: "https://dev.example.com" });
    expect(parsed.env).toEqual({ retries: "2", verbose: "true" });
    expect(parsed.envByEnvironment).toEqual({ staging: { retries: "3" } });
    expect(parsed.description).toBeNull();
    const input = toSuiteInput(parsed);
    expect(input.baseUrlByEnvironment).toEqual({ dev: "https://dev.example.com" });
    expect(input.envByEnvironment).toEqual({ staging: { retries: "3" } });
    expect(suiteUpdateSchema.parse({ name: "Renamed" })).toMatchObject({
      name: "Renamed",
    });
    expect(
      toSuiteInput({
        ...parsed,
        baseUrlByEnvironment: undefined as never,
        envByEnvironment: undefined as never,
      }).baseUrlByEnvironment,
    ).toEqual({});
  });

  it("parses specs with defaults, updates, runs and quarantine transforms", () => {
    const parsed = specSchema.parse({
      suiteId: "suite-1",
      path: "playwright/e2e//ReserveStock.spec.ts",
      name: "  ",
      description: "desc",
      content: "test()",
      env: { retries: 1 },
      envByEnvironment: { staging: { retries: 2 } },
      metadata: { a: 1 },
    });
    expect(parsed.path).toBe("e2e/ReserveStock.spec.ts");
    expect(parsed.name).toBeNull();
    expect(parsed.stage).toBe("green");
    const specInput = toSpecInput({
      ...parsed,
      name: null,
      envByEnvironment: undefined,
      stage: undefined,
    });
    expect(specInput.name).toBe("ReserveStock");
    expect(specInput.stage).toBe("green");
    expect(specInput.envByEnvironment).toEqual({});
    expect(
      toSpecInput({
        ...parsed,
        name: "Custom",
        envByEnvironment: { staging: { retries: "4" } },
        stage: "red",
      }),
    ).toMatchObject({
      name: "Custom",
      stage: "red",
      envByEnvironment: { staging: { retries: "4" } },
    });

    const updated = specUpdateSchema.parse({
      suiteId: "suite-2",
      quarantined: true,
      quarantineReason: "flaky",
    });
    expect(updated.suiteId).toBe("suite-2");
    expect(updated.quarantined).toBe(true);
    expect(updated.quarantineReason).toBe("flaky");

    expect(
      quarantineSchema.parse({ quarantined: true, reason: "known" }),
    ).toEqual({ quarantined: true, reason: "known" });
    expect(
      quarantineSchema.parse({ quarantined: false, quarantineReason: "legacy" }),
    ).toEqual({ quarantined: false, reason: "legacy" });
    expect(
      quarantineSchema.parse({ quarantined: true, reason: "  " }),
    ).toEqual({ quarantined: true, reason: null });
    expect(quarantineSchema.parse({ quarantined: true })).toEqual({
      quarantined: true,
      reason: null,
    });

    const run = runSchema.parse({
      specId: "spec-1",
      env: { retries: 1 },
      environment: "staging",
      browser: "firefox",
      baseUrl: "https://staging.example.com",
    });
    expect(run.environment).toBe("staging");
    expect(run.env).toEqual({ retries: "1" });
    expect(BROWSER_OPTIONS).toBe(BROWSERS);
  });

  it("describes issues and reads the runner version", () => {
    const result = suiteSchema.safeParse({ key: "", name: "" });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(describeIssues(result.error)).toContain("A suite needs a key");
    }
    const old = process.env.RUNNER_VERSION;
    try {
      delete process.env.RUNNER_VERSION;
      expect(runnerVersion()).toBe("1.66.1");
      process.env.RUNNER_VERSION = " 1.99.0 ";
      expect(runnerVersion()).toBe("1.99.0");
      process.env.RUNNER_VERSION = "   ";
      expect(runnerVersion()).toBe("1.66.1");
    } finally {
      if (old === undefined) delete process.env.RUNNER_VERSION;
      else process.env.RUNNER_VERSION = old;
    }
  });
});

describe("signoff model and validation coverage", () => {
  it("recognises signoff decisions", () => {
    expect(isSignoffDecision("approved")).toBe(true);
    expect(isSignoffDecision("rejected")).toBe(true);
    expect(isSignoffDecision("needs_work")).toBe(true);
    expect(isSignoffDecision("maybe")).toBe(false);
    expect(SIGNOFF_DECISIONS).toEqual(["approved", "rejected", "needs_work"]);
    expect(SIGNOFF_DECISION_LABELS.needs_work).toBe("Needs work");
    expect(SIGNOFF_DECISION_TONES.rejected).toBe("bad");
  });

  it("parses signoff payloads and trims notes", () => {
    expect(signoffSchema.parse({ decision: "approved" })).toEqual({
      decision: "approved",
      comment: undefined,
    });
    expect(
      signoffSchema.parse({ decision: "rejected", comment: "  needs work  ", override: true }),
    ).toEqual({ decision: "rejected", comment: "needs work", override: true });
    expect(
      signoffSchema.parse({ decision: "needs_work", comment: "   " }),
    ).toEqual({ decision: "needs_work", comment: undefined });
    expect(
      signoffSchema.safeParse({ decision: "approved", comment: "x".repeat(4001) }).success,
    ).toBe(false);
  });
});

describe("signoff policy coverage", () => {
  it("evaluates every policy check and detail branch", () => {
    const passing = evaluateSignoffPolicy(makeRun(), false);
    expect(passing.passed).toBe(true);
    expect(passing.checks.map((check) => check.id)).toEqual([
      "decided",
      "executed",
      "evidence",
      "spec_version",
    ]);
    expect(passing.checks[1]?.detail).toBe("The runner produced a result.");
    expect(passing.checks[2]?.detail).toBe("Digest abcdef0123456789…");
    expect(passing.checks[3]?.detail).toBe("Version 1.");

    const running = evaluateSignoffPolicy(makeRun({ status: "running" }), false);
    expect(running.passed).toBe(false);
    expect(running.checks[0]).toMatchObject({
      id: "decided",
      ok: false,
      detail: "Status is running.",
    });
    expect(running.checks[1]).toMatchObject({ id: "executed", ok: true });

    const unavailable = evaluateSignoffPolicy(makeRun({ status: "unavailable" }), false);
    expect(unavailable.checks[1]).toMatchObject({
      ok: false,
      detail: "No runner was configured.",
    });

    const cancelled = evaluateSignoffPolicy(makeRun({ status: "cancelled" }), false);
    expect(cancelled.checks[1]).toMatchObject({
      ok: false,
      detail: "The run was cancelled.",
    });

    const unsigned = evaluateSignoffPolicy(
      makeRun({
        evidenceDigest: null,
        evidenceSignature: null,
        evidenceKeyId: null,
        specVersion: null,
      }),
      true,
    );
    expect(unsigned.passed).toBe(false);
    expect(unsigned.checks.find((check) => check.id === "evidence")).toMatchObject({
      ok: false,
      detail: "No evidence digest was recorded.",
    });
    expect(unsigned.checks.find((check) => check.id === "signed")).toMatchObject({
      ok: false,
      detail: "Evidence was not signed.",
    });
    expect(unsigned.checks.find((check) => check.id === "spec_version")).toMatchObject({
      ok: false,
      detail: "Spec version is unknown.",
    });

    const signedUnknownKey = evaluateSignoffPolicy(
      makeRun({ evidenceKeyId: null }),
      true,
    );
    expect(signedUnknownKey.checks.find((check) => check.id === "signed")).toMatchObject({
      ok: true,
      detail: "Key unknown.",
    });

    const extra = { id: "cycle", label: "Cycle is complete", ok: false, detail: "Missing cycle" };
    const withExtra = evaluateSignoffPolicy(makeRun(), false, extra);
    expect(withExtra.passed).toBe(false);
    expect(withExtra.checks.at(-1)).toEqual(extra);
    expect(evaluateSignoffPolicy(makeRun(), false, null).checks).toHaveLength(4);
  });

  it("validates every signoff refusal and acceptance path", () => {
    expect(validateSignoff(makeRun({ status: "unavailable" }), { decision: "approved" })).toEqual({
      ok: false,
      status: 422,
      message: "A run with no runner cannot be signed off.",
    });
    expect(validateSignoff(makeRun({ status: "cancelled" }), { decision: "rejected" })).toEqual({
      ok: false,
      status: 422,
      message: "A cancelled run cannot be signed off.",
    });
    expect(validateSignoff(makeRun({ status: "queued" }), { decision: "approved" })).toEqual({
      ok: false,
      status: 409,
      message: "Wait for the run to finish before signing off.",
    });
    expect(validateSignoff(makeRun({ status: "running" }), { decision: "approved" })).toEqual({
      ok: false,
      status: 409,
      message: "Wait for the run to finish before signing off.",
    });
    expect(
      validateSignoff(makeRun({ status: "failed", evidenceDigest: null }), {
        decision: "rejected",
      }),
    ).toEqual({
      ok: false,
      status: 409,
      message: "This run has no evidence digest to sign.",
    });
    expect(validateSignoff(makeRun({ status: "failed" }), { decision: "approved" })).toEqual({
      ok: false,
      status: 422,
      message: "A failed run needs an explicit override to approve.",
    });
    expect(
      validateSignoff(makeRun({ status: "failed" }), {
        decision: "approved",
        override: true,
      }),
    ).toEqual({
      ok: false,
      status: 422,
      message: "An override needs a comment explaining why.",
    });
    expect(
      validateSignoff(makeRun({ status: "failed" }), {
        decision: "approved",
        override: true,
        comment: "   ",
      }),
    ).toEqual({
      ok: false,
      status: 422,
      message: "An override needs a comment explaining why.",
    });
    expect(
      validateSignoff(makeRun({ status: "failed" }), {
        decision: "approved",
        override: true,
        comment: "known issue",
      }),
    ).toEqual({ ok: true });
    expect(
      validateSignoff(makeRun({ status: "failed" }), { decision: "rejected" }),
    ).toEqual({ ok: true });
    expect(
      validateSignoff(makeRun({ status: "failed" }), { decision: "needs_work" }),
    ).toEqual({ ok: true });
    expect(
      validateSignoff(makeRun({ status: "passed" }), { decision: "approved" }),
    ).toEqual({ ok: true });
    expect(signoffTargetKey("run", "run-1")).toBe("run:run-1");
    expect(signoffTargetKey("flow_run", "flow-1")).toBe("flow_run:flow-1");
  });
});
