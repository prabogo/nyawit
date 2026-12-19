import { describe, expect, it, spyOn } from "bun:test";
import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  extractRunFailure,
  parseCapturedTraces,
  parseConsoleMessages,
  parseRunReport,
  parseScreenshots,
} from "../src/lib/run-report";
import {
  buildBundleFiles,
  buildEvidenceManifest,
  canonicalJson,
  createEvidenceService,
  evidenceDigest,
  sha256Base64,
  zipStore,
} from "../src/lib/evidence";
import { createScenarioSpec } from "../src/lib/spec-creation";
import {
  defaultFlowName,
  describeCancelledFlowStep,
  describeFlowFailure,
  describeSkippedStep,
  emptyE2eFlowRunProgress,
  emptyE2eFlowRunSummary,
  flowProgressPercent,
  isE2eFlowRunStatus,
  isE2eFlowStepKind,
  isE2eFlowStepRunStatus,
  orderSteps,
  resolveFlowOutcome,
  stepStatusFromRun,
  summariseE2eFlowRuns,
} from "../src/lib/e2e-flow-model";
import {
  buildDefinitionOfDone,
  canRunStage,
  expectedStatusForCycleStage,
  isTestCycleStage,
  isTestCycleStatus,
  nextCycleAction,
  nextTestCycleStatus,
  normaliseTestCycleStatus,
  reviewBucketForCycle,
  signoffRunIdForCycle,
  stageForCycleStatus,
  summariseTestCycles,
  testCycleVerdict,
  type TestCycle,
  type TestCycleStatus,
} from "../src/lib/test-cycle-model";
import {
  TestCycleError,
  createTestCycleService,
} from "../src/lib/test-cycle-service";
import type { Run } from "../src/lib/suite-model";

function sampleRun(overrides: Partial<Run> = {}): Run {
  return {
    id: "run_1",
    specId: "spec_1",
    specName: "Reserve Stock",
    specPath: "e2e/ReserveStock.spec.ts",
    suiteId: "suite_1",
    suiteKey: "demo",
    status: "passed",
    stage: "green",
    expectation: "met",
    browser: "chromium",
    totalTests: 1,
    passedTests: 1,
    failedTests: 0,
    pendingTests: 0,
    durationMs: 10,
    failedTestName: null,
    triggeredBy: "user-1",
    startedAt: "2026-01-01T00:00:00.000Z",
    finishedAt: "2026-01-01T00:00:01.000Z",
    createdAt: "2026-01-01T00:00:01.000Z",
    specVersion: 3,
    playwrightVersion: "1.50.1",
    evidenceDigest: "abc",
    evidenceSignature: null,
    evidenceKeyId: null,
    evidenceFrozenAt: null,
    baseUrl: "https://example.test",
    env: { tenant_id: "t1" },
    exitCode: 0,
    error: null,
    output: null,
    metadata: {},
    screenshots: [],
    tests: [
      {
        id: "t1",
        ordinal: 0,
        title: "reserves",
        fullTitle: "Reserve Stock › reserves",
        state: "passed",
        durationMs: 5,
        errorMessage: null,
        errorStack: null,
        requests: [],
        screenshots: [],
      },
    ],
    ...overrides,
  };
}

async function rejected(
  promise: Promise<unknown>,
  matcher: Record<string, unknown>,
): Promise<void> {
  let caught: unknown;
  try {
    await promise;
  } catch (error) {
    caught = error;
  }
  expect(caught).toMatchObject(matcher);
}

describe("run report parsing branches", () => {
  it("parses console messages with fallbacks and circular text", () => {
    expect(parseConsoleMessages(null)).toEqual([]);
    const circular: Record<string, unknown> = {};
    circular.self = circular;

    const messages = parseConsoleMessages([
      null,
      { kind: "pageerror" },
      { text: "plain" },
      {
        kind: "console",
        text: { a: 1 },
        level: "warn",
        location: "loc",
        stack: "st",
        at: "t",
        titlePath: ["Root", 2, "Test"],
      },
      { kind: "error", text: circular },
    ]);

    expect(messages[0]).toEqual({
      kind: "pageerror",
      level: "error",
      text: "",
      location: null,
      stack: null,
      at: null,
      titlePath: [],
    });
    expect(messages[1]!.level).toBe("log");
    expect(messages[1]!.kind).toBe("console");
    expect(messages[2]).toMatchObject({
      level: "warn",
      text: '{"a":1}',
      location: "loc",
      stack: "st",
      at: "t",
      titlePath: ["Root", "Test"],
    });
    expect(messages[3]!.text).toBe("");
    expect(messages[3]!.kind).toBe("console");
  });

  it("parses traces and screenshots with missing values", () => {
    expect(parseCapturedTraces(undefined)).toEqual([]);
    expect(parseCapturedTraces([null, { dataBase64: "" }])).toEqual([]);

    const traces = parseCapturedTraces([
      {
        dataBase64: "abc",
        title: "t",
        titlePath: ["Root", 1, "Test"],
        fileName: "f.zip",
        contentType: "application/zip",
        byteSize: 7,
        capturedAt: "2026-01-01T00:00:00.000Z",
      },
      { dataBase64: "aGk=", titlePath: "bad" },
    ]);
    expect(traces[0]).toMatchObject({
      title: "t",
      titlePath: ["Root", "Test"],
      fileName: "f.zip",
      byteSize: 7,
    });
    expect(traces[1]).toEqual({
      title: null,
      titlePath: [],
      fileName: "trace.zip",
      contentType: "application/zip",
      byteSize: 3,
      dataBase64: "aGk=",
      capturedAt: null,
    });

    expect(parseScreenshots("bad")).toEqual([]);
    expect(parseScreenshots([null, { dataBase64: "" }])).toEqual([]);

    const shots = parseScreenshots([
      {
        dataBase64: "abc",
        phase: "before",
        command: "goto",
        titlePath: ["Root", 3],
        contentType: "image/jpeg",
        width: 10,
        height: 20,
        byteSize: 5,
        capturedAt: "2026-01-01T00:00:00.000Z",
      },
      { dataBase64: "abcdef", phase: "nope", titlePath: "bad" },
    ]);
    expect(shots[0]).toMatchObject({
      phase: "before",
      command: "goto",
      titlePath: ["Root"],
      contentType: "image/jpeg",
      width: 10,
      height: 20,
      byteSize: 5,
    });
    expect(shots[1]).toMatchObject({
      phase: "step",
      command: null,
      titlePath: [],
      contentType: "image/png",
      width: null,
      height: null,
      capturedAt: null,
    });
    expect(shots[1]!.byteSize).toBe(4);
  });

  it("collects tests, matches calls and console, and handles failures", () => {
    const circular: Record<string, unknown> = {};
    circular.self = circular;

    const report = {
      config: {
        use: { browserName: "webkit" },
      },
      stats: { expected: 1, unexpected: 1, flaky: 0, skipped: 1 },
      suites: [
        null,
        {
          title: "Root",
          specs: [
            null,
            { title: "Passes", ok: true, tests: [] },
            { title: "Broken", ok: false, tests: [] },
          ],
          suites: [
            null,
            {
              title: "Child",
              specs: [
                {
                  title: "Tests",
                  tests: [
                    { status: "expected" },
                    { status: "unexpected" },
                    { status: "skipped" },
                    { results: [{ status: "passed" }] },
                    { results: [{ status: "timedout" }] },
                    { results: [{ status: "interrupted" }] },
                    { results: [{ status: "skipped" }] },
                    { results: "bad", state: "passed" },
                    { state: "failed" },
                    { state: "pending" },
                    { state: "weird" },
                    { results: [{ status: "unknown" }], state: "pending" },
                    {
                      results: [
                        {
                          status: "failed",
                          duration: 4,
                          errors: [{}, { message: "from errors" }],
                        },
                      ],
                      status: "unexpected",
                    },
                    {
                      results: [
                        {
                          status: "failed",
                          error: { stack: "stack only" },
                        },
                      ],
                    },
                    {
                      results: [
                        {
                          status: "failed",
                          displayError: "line one\nline two",
                        },
                      ],
                    },
                    {
                      results: [{ status: "failed", displayError: "single" }],
                    },
                    {
                      results: [{ status: "failed", err: "plain err" }],
                    },
                    { status: "expected", err: { message: "top err" } },
                    { status: "expected", error: { message: "top error" } },
                    { status: "expected", results: [{ status: "failed", duration: 2 }], duration: 9 },
                    { status: "expected", results: [null, { status: "passed", duration: 3 }] },
                    { status: "expected", results: [], duration: 9 },
                    { status: "expected", error: { message: "line\nstack" } },
                    { status: "expected", results: [{ status: "failed", err: "display err" }] },
                  ],
                },
                { title: "Empty title", tests: [] },
              ],
            },
          ],
        },
      ],
    };

    const httpCalls = [
      { method: "GET", url: "a", status: 200, durationMs: 1 },
      { method: "GET", url: "b", status: 200, durationMs: 1, titlePath: [] },
      { method: "GET", url: "c", status: 200, durationMs: 1, titlePath: ["Child", "Other"] },
      { method: "GET", url: "d", status: 200, durationMs: 1, titlePath: ["Root", "Other", "X"] },
      { method: "GET", url: "e", status: 200, durationMs: 1, titlePath: ["Root", "Child", "Tests"] },
      { method: "GET", url: "f", status: 200, durationMs: 1, titlePath: ["Child", "Tests"] },
      { method: "GET", url: "g", status: 200, durationMs: 1, titlePath: ["Root", "Wrong", "Tests"] },
    ];

    const rawConsole = [
      { kind: "console", text: "root", titlePath: ["Root"] },
      { kind: "console", text: "other", titlePath: ["Root", "Wrong", "Tests"] },
      { kind: "console", text: "short", titlePath: ["Tests"] },
      { kind: "console", text: "matched", titlePath: ["Root", "Child", "Tests"] },
    ];

    const parsed = parseRunReport(report, httpCalls, [
      { dataBase64: "abc", phase: "step" },
    ], rawConsole);

    expect(parsed.browser).toBe("webkit");
    expect(parsed.missingTests).toBe(0);
    expect(parsed.screenshots).toHaveLength(1);
    expect(parsed.tests.map((test) => test.state)).toEqual([
      "passed",
      "skipped",
      "passed",
      "failed",
      "skipped",
      "passed",
      "failed",
      "failed",
      "skipped",
      "passed",
      "failed",
      "pending",
      "skipped",
      "pending",
      "failed",
      "failed",
      "failed",
      "failed",
      "failed",
      "passed",
      "passed",
      "passed",
      "passed",
      "passed",
      "passed",
      "passed",
      "skipped",
    ]);

    const tests = parsed.tests;
    expect(tests[0]).toMatchObject({
      title: "Passes",
      fullTitle: "Root › Passes",
      state: "passed",
      durationMs: null,
      errorMessage: null,
      errorStack: null,
      console: [],
    });
    expect(tests[1]!.title).toBe("Broken");
    expect(tests[13]!.state).toBe("pending");
    expect(tests[14]).toMatchObject({
      errorMessage: "from errors",
      durationMs: 4,
    });
    expect(tests[15]!.errorStack).toBe("stack only");
    expect(tests[16]).toMatchObject({
      errorMessage: "line one",
      errorStack: "line two",
    });
    expect(tests[17]).toMatchObject({ errorMessage: "single", errorStack: null });
    expect(tests[18]).toMatchObject({ errorMessage: "plain err", errorStack: null });
    expect(tests[19]).toMatchObject({ errorMessage: "top err", errorStack: null });
    expect(tests[20]).toMatchObject({ errorMessage: "top error", errorStack: null });
    expect(tests[21]!.durationMs).toBe(2);
    expect(tests[22]!.durationMs).toBe(3);
    expect(tests[23]!.durationMs).toBe(9);
    expect(tests[24]).toMatchObject({
      errorMessage: "line\nstack",
      errorStack: null,
    });
    expect(tests[25]!.errorMessage).toBe("display err");

    const childTests = tests.filter((test) => test.title === "Tests");
    expect(childTests[0]!.requests.map((call) => call.url)).toEqual(["e", "f"]);
    expect(childTests[0]!.console?.map((message) => message.text)).toEqual([
      "short",
      "matched",
    ]);
    expect(childTests[0]!.fullTitle).toBe("Root › Child › Tests");
    expect(parseRunReport(null).tests).toEqual([]);
  });

  it("parses browser fallbacks, display edge cases and trace attachments", () => {
    const parsed = parseRunReport(
      {
        browser: "firefox",
        totalDuration: 5.6,
        totalTests: 4,
        suites: [
          {
            title: "Root",
            specs: [
              {
                title: "Spec",
                tests: [
                  {
                    results: [
                      {
                        status: "failed",
                        startTime: "2026-01-01T00:00:00.000Z",
                        attachments: [
                          null,
                          { name: "shot", contentType: "text/plain", path: "foo.txt" },
                          { contentType: "application/zip", path: "artifacts/Trace.zip" },
                          { path: "artifacts/trace.zip" },
                          { name: "trace-named", body: "aGVsbG8=" },
                        ],
                      },
                      { status: "failed", attachments: "none" },
                      {
                        status: "failed",
                        attachments: [
                          {
                            name: "trace-body",
                            contentType: "application/zip",
                            path: "C:\\tmp\\trace.zip",
                            body: "Ym9keQ==",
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
      },
      [],
      [],
      [],
    );

    expect(parsed.browser).toBe("firefox");
    expect(parsed.durationMs).toBe(6);
    expect(parsed.missingTests).toBe(3);
    expect(parsed.traceAttachments).toHaveLength(4);
    expect(parsed.traceAttachments![0]).toMatchObject({
      fileName: "Trace.zip",
      contentType: "application/zip",
      path: "artifacts/Trace.zip",
    });
    expect(parsed.traceAttachments![1]).toMatchObject({
      fileName: "trace.zip",
      contentType: "application/zip",
    });
    expect(parsed.traceAttachments![2]).toMatchObject({
      fileName: "trace.zip",
      bodyBase64: "aGVsbG8=",
      contentType: "application/zip",
    });
    expect(parsed.traceAttachments![3]!.fileName).toBe("trace.zip");

    const fromProjects = parseRunReport({
      config: { projects: [{ use: { browserName: "chromium" } }] },
      suites: [],
    });
    expect(fromProjects.browser).toBe("chromium");

    const fromProjectName = parseRunReport({
      config: { projects: [{ name: "named" }] },
      suites: [],
    });
    expect(fromProjectName.browser).toBe("named");

    const emptyFailure = parseRunReport({
      suites: [{ specs: [{ title: "T", tests: [{ status: "failed", results: [{ status: "failed", displayError: "\n" }] }] }] }],
    });
    expect(emptyFailure.tests[0]).toMatchObject({
      errorMessage: null,
      errorStack: null,
    });

    const fromDuration = parseRunReport({
      duration: 12.4,
      totalDuration: 5,
      stats: {},
      suites: [],
    });
    expect(fromDuration.durationMs).toBe(5);
    expect(fromDuration.missingTests).toBe(0);
    expect(fromDuration.browser).toBeNull();

    expect(parseRunReport({ duration: 12.4, suites: [] }).durationMs).toBe(12);
    expect(parseRunReport({ suites: "bad" }).tests).toEqual([]);
    expect(parseRunReport({ suites: [{ specs: [{ tests: [] }] }] }).tests[0]!.title).toBe(
      "(untitled)",
    );
  });

  it("extracts known failure lines", () => {
    expect(extractRunFailure("at thing\nTypeError: broke")).toBe("TypeError: broke");
    expect(extractRunFailure("Cannot find module 'x'")).toContain("Cannot find module");
    expect(extractRunFailure("No tests found\nmore")).toContain("No tests found");
    expect(extractRunFailure("Executable doesn't exist at /x")).toContain(
      "Executable doesn't exist",
    );
    expect(extractRunFailure("browserType.launch: failed")).toContain(
      "browserType.launch:",
    );
    expect(extractRunFailure("nothing to report")).toBeNull();
  });
});

describe("evidence service branches", () => {
  it("hashes base64 data and bundles zero-length entries with extensions", () => {
    expect(sha256Base64(Buffer.from("hello").toString("base64"))).toBe(
      "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824",
    );

    const baseRun = sampleRun();
    const signed = sampleRun({
      evidenceSignature: "sig",
      evidenceKeyId: "test",
      evidenceFrozenAt: "2026-01-01T00:00:00.000Z",
      screenshots: [
        {
          id: "shot_1",
          ordinal: 0,
          phase: "step",
          command: null,
          title: null,
          titlePath: [],
          contentType: "image/png",
          width: null,
          height: null,
          byteSize: 0,
          sha256: null,
          capturedAt: null,
        },
      ],
      tests: [
        {
          ...baseRun.tests[0]!,
          requests: [
            {
              method: "GET",
              url: "https://example.test/a",
              status: 200,
              durationMs: 1,
              requestHeaders: { accept: "application/json" },
            },
            {
              method: "POST",
              url: "https://example.test/b",
              status: null,
              durationMs: null,
            },
          ],
        },
      ],
      traces: [
        {
          id: "trace/one",
          title: "t",
          titlePath: ["t"],
          ordinal: 0,
          fileName: "trace.zip",
          contentType: "application/zip",
          byteSize: 0,
          sha256: null,
          capturedAt: null,
        },
      ],
    });
    const manifest = buildEvidenceManifest(signed);
    expect(manifest.traces).toHaveLength(1);

    const files = buildBundleFiles(
      signed,
      manifest,
      [
        { id: "empty", contentType: "image/png", data: new Uint8Array() },
        { id: "shot/1", contentType: "image/jpeg", data: new Uint8Array([1]) },
        { id: "shot 2", contentType: "image/webp", data: new Uint8Array([2]) },
      ],
      [
        { id: "empty", fileName: "trace.zip", contentType: "application/zip", data: new Uint8Array() },
        { id: "trace/1", fileName: "trace.zip", contentType: "application/zip", data: new Uint8Array([3]) },
      ],
    );
    const names = files.map((file) => file.name);
    expect(names).not.toContain("screenshots/empty.png");
    expect(names).toContain("screenshots/shot_1.jpg");
    expect(names).toContain("screenshots/shot_2.webp");
    expect(names).toContain("traces/trace_1-trace.zip");

    const bytes = zipStore(files);
    expect(bytes[0]).toBe(0x50);
  });

  it("loads signing keys from PEM, files, DER and supports disabled state", () => {
    const pair = generateKeyPairSync("ed25519");
    const pem = pair.privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    const der = pair.privateKey
      .export({ type: "pkcs8", format: "der" })
      .toString("base64");
    const dir = mkdtempSync(join(tmpdir(), "nyawit-evidence-"));
    const keyFile = join(dir, "key.pem");
    writeFileSync(keyFile, pem);

    try {
      for (const signingKey of [pem, keyFile, der]) {
        const evidence = createEvidenceService({
          dir,
          keyId: "k1",
          signingKey,
        });
        expect(evidence.enabled).toBe(true);
        expect(evidence.algorithm).toBe("ed25519");
        expect(evidence.publicKeyPem()).toContain("BEGIN PUBLIC KEY");
        const signed = evidence.signDigest("digest");
        expect(signed).not.toBeNull();
        expect(evidence.verifyDigest("digest", signed!.signature, null)).toBe(true);
        expect(evidence.verifyDigest("digest", signed!.signature, "k1")).toBe(true);
        expect(evidence.verifyDigest("digest", signed!.signature, "other")).toBe(false);
        expect(
          evidence.verifyDigest("digest", undefined as unknown as string, "k1"),
        ).toBe(false);
      }

      const disabled = createEvidenceService({
        dir,
        keyId: "k1",
        signingKey: "not-a-valid-key",
      });
      expect(disabled.enabled).toBe(false);
      expect(disabled.publicKeyPem()).toBeNull();
      expect(disabled.signDigest("digest")).toBeNull();
      expect(disabled.verifyDigest("digest", "sig", "k1")).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("reads a signing key when existsSync flips between checks", () => {
    const pair = generateKeyPairSync("ed25519");
    const pem = pair.privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    const existsSpy = spyOn(fs, "existsSync")
      .mockReturnValueOnce(false)
      .mockReturnValueOnce(true);
    const readSpy = spyOn(fs, "readFileSync").mockReturnValue(pem);
    try {
      const evidence = createEvidenceService({
        dir: "/tmp/none",
        keyId: "k1",
        signingKey: "virtual-key-file",
      });
      expect(evidence.enabled).toBe(true);
      expect(evidence.publicKeyPem()).toContain("BEGIN PUBLIC KEY");
    } finally {
      existsSpy.mockRestore();
      readSpy.mockRestore();
    }
  });

  it("canonicalises arrays and skips undefined values", () => {
    expect(canonicalJson({ b: [1, { z: 1, a: 2 }], a: 1, c: undefined })).toBe(
      '{"a":1,"b":[1,{"a":2,"z":1}]}',
    );
    const manifest = buildEvidenceManifest(sampleRun());
    expect(evidenceDigest(manifest)).toHaveLength(64);
  });
});

describe("scenario spec creation", () => {
  function fakeStore(options: { suite?: unknown; sync?: boolean } = {}) {
    const created: unknown[] = [];
    const synced: unknown[] = [];
    const store = {
      getSuite: async () => (options.suite === undefined ? { id: "suite1", env: { tenant: "t1" } } : options.suite),
      createSpec: async (input: unknown) => {
        created.push(input);
        return { id: "spec1", ...(input as object) };
      },
      ...(options.sync === false
        ? {}
        : {
            syncSpecAssets: async (id: string, assets: string[]) => {
              synced.push({ id, assets });
            },
          }),
    };
    return { store: store as never, created, synced };
  }

  it("rejects an unknown suite and unset env references", async () => {
    const missingSuite = fakeStore({ suite: null });
    await rejected(createScenarioSpec(
        missingSuite.store,
        {
          suiteId: "missing",
          name: "Checkout",
          description: null,
          steps: [],
        },
        null,
      ), { status: 422 });

    const missingEnv = fakeStore();
    await rejected(createScenarioSpec(
        missingEnv.store,
        {
          suiteId: "suite1",
          name: "Checkout",
          description: null,
          steps: [
            {
              action: "fill",
              strategy: "testid",
              target: "email",
              value: "$missing",
              present: true,
            },
          ],
        },
        null,
      ), { status: 422 });
  });

  it("generates a spec and syncs uploaded assets", async () => {
    const fake = fakeStore();
    const result = await createScenarioSpec(
      fake.store,
      {
        suiteId: "suite1",
        name: "Checkout Flow",
        description: "desc",
        steps: [
          {
            action: "uploadFile",
            strategy: "testid",
            target: "file",
            value: "$tenant",
            present: true,
            assetId: "asset_1",
          },
        ],
        metadata: { source: "recording" },
      },
      "user-1",
    );

    expect(result.id).toBe("spec1");
    expect(fake.synced).toEqual([{ id: "spec1", assets: ["asset_1"] }]);
    const input = fake.created[0] as {
      metadata: Record<string, unknown>;
      name: string;
      path: string;
      content: string;
    };
    expect(input.name).toBe("CheckoutFlow");
    expect(input.path).toBe("e2e/CheckoutFlow.spec.ts");
    expect(input.metadata.assets).toEqual(["asset_1"]);
    expect(input.metadata.source).toBe("recording");
    expect(input.content).toContain("uploadAsset");
  });

  it("creates a spec without assets or optional asset sync", async () => {
    const fake = fakeStore({ sync: false });
    await createScenarioSpec(
      fake.store,
      {
        suiteId: "suite1",
        name: "Simple",
        description: null,
        steps: [
          {
            action: "goto",
            strategy: "testid",
            target: "",
            value: "/home",
            present: true,
          },
        ],
      },
      null,
    );
    const input = fake.created[0] as { metadata: Record<string, unknown> };
    expect(input.metadata.assets).toBeUndefined();
  });
});

describe("flow and cycle model branches", () => {
  it("orders steps and maps flow statuses", () => {
    expect(orderSteps([{ ordinal: 9, name: "a" }, { name: "b" }])).toEqual([
      { ordinal: 0, name: "a" },
      { ordinal: 1, name: "b" },
    ]);
    expect(isE2eFlowStepKind("spec")).toBe(true);
    expect(isE2eFlowRunStatus("passed")).toBe(true);
    expect(isE2eFlowRunStatus("nope")).toBe(false);
    expect(isE2eFlowStepRunStatus("skipped")).toBe(true);
    expect(isE2eFlowStepRunStatus("nope")).toBe(false);
    expect(defaultFlowName("")).toBe("Untitled flow");
    expect(emptyE2eFlowRunProgress("f").status).toBe("idle");
    expect(flowProgressPercent(1, 2)).toBe(50);
    expect(emptyE2eFlowRunSummary().total).toBe(0);
    expect(stepStatusFromRun("errored")).toBe("errored");
    expect(stepStatusFromRun("passed")).toBe("passed");
    expect(resolveFlowOutcome([{ status: "cancelled" }])).toBe("cancelled");
    expect(describeFlowFailure({
      ordinal: 0,
      name: "A",
      kind: "spec",
      status: "cancelled",
      error: null,
    })).toBe("1. A (Spec) was stopped before it finished.");
    expect(describeFlowFailure({
      ordinal: 0,
      name: "A",
      kind: "spec",
      status: "errored",
      error: null,
    })).toBe("1. A (Spec) errored: it produced no readable result");
    expect(describeFlowFailure({
      ordinal: 0,
      name: "A",
      kind: "spec",
      status: "failed",
      error: null,
    })).toBe("1. A (Spec) failed: it did not pass");
    expect(describeFlowFailure({
      ordinal: 0,
      name: "A",
      kind: "spec",
      status: "unavailable",
      error: null,
    })).toBe("1. A (Spec) could not execute: its target is not configured");
    expect(describeSkippedStep({ ordinal: 0, name: "A" })).toContain("step 1 (A)");
    expect(describeCancelledFlowStep()).toBe("Not run: the flow was stopped before this step.");
    expect(
      summariseE2eFlowRuns([
        { status: "passed" },
        { status: "failed" },
        { status: "errored" },
        { status: "cancelled" },
        { status: "unavailable" },
      ]),
    ).toEqual({
      total: 5,
      passed: 1,
      failed: 1,
      errored: 1,
      unavailable: 1,
      cancelled: 1,
      latestStatus: "passed",
    });
    expect(summariseE2eFlowRuns([]).latestStatus).toBeNull();
  });

  it("covers cycle stage guards, verdicts and next actions", () => {
    expect(isTestCycleStage("red")).toBe(true);
    expect(isTestCycleStage("blue")).toBe(false);
    expect(isTestCycleStatus("complete")).toBe(true);
    expect(isTestCycleStatus("nope")).toBe(false);
    expect(normaliseTestCycleStatus(undefined)).toBe("red_expected");
    expect(normaliseTestCycleStatus("stale")).toBe("stale");
    expect(expectedStatusForCycleStage("red")).toBe("failed");
    expect(expectedStatusForCycleStage("green")).toBe("passed");
    expect(expectedStatusForCycleStage("refactor")).toBe("passed");
    expect(canRunStage("stale", "red")).toBe(true);
    expect(stageForCycleStatus("abandoned")).toBeNull();
    expect(
      signoffRunIdForCycle({
        greenRunId: null,
        greenRun: null,
        refactorRunId: null,
        refactorRun: null,
      }),
    ).toBeNull();
    expect(
      nextTestCycleStatus({
        stage: "refactor",
        runStatus: "failed",
        requireRefactor: true,
      }),
    ).toEqual({ status: "refactor_expected", complete: false });
    expect(
      nextTestCycleStatus({
        stage: "red",
        runStatus: "failed",
        requireRefactor: false,
      }),
    ).toEqual({ status: "green_expected", complete: false });

    expect(
      testCycleVerdict({
        status: "abandoned",
        redRun: null,
      }),
    ).toBe("abandoned");

    expect(nextCycleAction({ status: "abandoned", verdict: "abandoned" })).toContain(
      "abandoned",
    );
    expect(nextCycleAction({ status: "red_expected", verdict: "unmet" })).toContain(
      "red run passed",
    );
    expect(nextCycleAction({ status: "red_expected", verdict: "pending" })).toBe(
      "Write the failing test, then run stage `red`.",
    );
    expect(nextCycleAction({ status: "green_expected", verdict: "pending" })).toBe(
      "Implement the behaviour, then run stage `green`.",
    );
    expect(nextCycleAction({ status: "refactor_expected", verdict: "pending" })).toBe(
      "Refactor with the test still green, then run stage `refactor`.",
    );
    expect(nextCycleAction({ status: "stale", verdict: "stale" })).toBe(
      "The spec changed after red. Restart with a fresh red run.",
    );
    expect(nextCycleAction({ status: "complete", verdict: "met" })).toBe(
      "Cycle complete. A human can sign off the final passing run.",
    );
    expect(
      nextCycleAction({ status: "queued" as TestCycleStatus, verdict: "pending" }),
    ).toBe("Start a test cycle to begin.");

    const cycleBase = {
      redRun: null,
      signedOff: false,
      verdict: "pending" as const,
    };
    expect(reviewBucketForCycle({ ...cycleBase, status: "abandoned" })).toBeNull();
    expect(reviewBucketForCycle({ ...cycleBase, status: "complete", signedOff: true })).toBeNull();
    expect(reviewBucketForCycle({ ...cycleBase, status: "green_expected" })).toBe(
      "implement_green",
    );
    expect(
      summariseTestCycles([
        {
          status: "complete",
          signedOff: true,
        } as TestCycle,
        { status: "green_expected" } as TestCycle,
        { status: "stale" } as TestCycle,
        { status: "abandoned" } as TestCycle,
      ]),
    ).toEqual({ total: 4, complete: 1, pending: 1, stale: 1, awaitingSignoff: 0 });

    const done = buildDefinitionOfDone({
      status: "complete",
      specVersion: null,
      redRun: { id: "r", status: "failed", specVersion: 2 },
      greenRun: { id: "g", status: "passed", specVersion: 2 },
      refactorRun: { id: "f", status: "passed", specVersion: 2 },
      requireRefactor: true,
    });
    expect(done.passed).toBe(true);
    const missingRefactor = buildDefinitionOfDone({
      status: "complete",
      specVersion: 2,
      redRun: { id: "r", status: "failed", specVersion: 2 },
      greenRun: { id: "g", status: "passed", specVersion: 2 },
      refactorRun: null,
      requireRefactor: true,
    });
    expect(missingRefactor.passed).toBe(false);
    const incomplete = buildDefinitionOfDone({
      status: "green_expected",
      specVersion: 2,
      redRun: null,
      greenRun: null,
      refactorRun: null,
      requireRefactor: false,
    });
    expect(incomplete.passed).toBe(false);
  });
});

describe("test cycle service branches", () => {
  function makeService(options: {
    cycle?: Partial<TestCycle> | null;
    missingTarget?: boolean;
    updateNull?: boolean;
    current?: Partial<TestCycle> | null;
    latest?: Partial<TestCycle> | null;
    createNull?: boolean;
  } = {}) {
    const cycle = {
      id: "cycle_1",
      specId: "spec_1",
      specName: "Spec",
      specPath: "e2e/Spec.spec.ts",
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
      createdAt: null,
      completedAt: null,
      abandonedAt: null,
      definitionOfDone: { passed: false, checks: [] },
      ...(options.cycle ?? {}),
    };

    const updates: Array<{ id: string; patch: Record<string, unknown> }> = [];
    const store = {
      get: async () => (options.cycle === null ? null : cycle),
      currentForSpec: async () =>
        options.current === null
          ? null
          : { ...cycle, ...(options.current ?? {}) },
      latestForSpec: async () =>
        options.latest === null || options.latest === undefined
          ? null
          : { ...cycle, ...options.latest },
      list: async () => [cycle],
      create: async () => (options.createNull ? null : cycle),
      update: async (id: string, patch: Record<string, unknown>) => {
        updates.push({ id, patch });
        if (options.updateNull) return null;
        return { ...cycle, ...patch };
      },
      attachRun: async () => {},
    } as never;

    const suiteStore = {
      getRunTarget: async () =>
        options.missingTarget ? null : { specId: "spec_1", specVersion: 1 },
      setSpecStage: async () => true,
    } as never;
    const suiteRuns = {
      run: async () => ({ id: "run_1", status: "passed", specVersion: 1 } as Run),
    } as never;

    return {
      service: createTestCycleService({
        store,
        suiteStore,
        suiteRuns,
      }),
      cycle,
      updates,
    };
  }

  it("delegates reads and lists cycles", async () => {
    const { service, cycle } = makeService();
    expect((await service.get("cycle_1"))?.id).toBe(cycle.id);
    expect((await service.currentForSpec("spec_1"))?.id).toBe(cycle.id);
    expect(await service.list()).toHaveLength(1);
    expect(await service.list({ specId: "spec_1", status: "red_expected", limit: 1 })).toHaveLength(1);
  });

  it("abandons active cycles and guards terminal states", async () => {
    const active = makeService();
    const abandoned = await active.service.abandon("cycle_1");
    expect(abandoned.status).toBe("abandoned");

    const already = makeService({ cycle: { status: "abandoned" } });
    expect((await already.service.abandon("cycle_1")).status).toBe("abandoned");

    const complete = makeService({ cycle: { status: "complete" } });
    let instanceError: unknown;
    try {
      await complete.service.abandon("cycle_1");
    } catch (error) {
      instanceError = error;
    }
    expect(instanceError).toBeInstanceOf(TestCycleError);

    const missing = makeService({ cycle: null });
    await rejected(missing.service.abandon("cycle_1"), { status: 404 });

    const gone = makeService({ updateNull: true });
    await rejected(gone.service.abandon("cycle_1"), {
      status: 404,
    });
  });

  it("reports status with current, latest and no cycle", async () => {
    const active = makeService();
    const activeStatus = await active.service.statusForSpec("spec_1");
    expect(activeStatus.current?.id).toBe("cycle_1");
    expect(activeStatus.latest?.id).toBe("cycle_1");
    expect(activeStatus.next).toContain("Write the failing test");

    const latestOnly = makeService({
      current: null,
      latest: { status: "complete", verdict: "met" },
    });
    const latestStatus = await latestOnly.service.statusForSpec("spec_1");
    expect(latestStatus.current).toBeNull();
    expect(latestStatus.latest?.status).toBe("complete");
    expect(latestStatus.next).toContain("Cycle complete");

    const none = makeService({ current: null, latest: null });
    const noneStatus = await none.service.statusForSpec("spec_1");
    expect(noneStatus.next).toBe("Start a test cycle to begin.");

    const unmet = makeService({
      current: { status: "red_expected", redRun: { id: "r", status: "passed", specVersion: 1 } },
    });
    const unmetStatus = await unmet.service.statusForSpec("spec_1");
    expect(unmetStatus.next).toContain("red run passed");
  });

  it("handles missing targets and failing creates", async () => {
    const missingTarget = makeService({ missingTarget: true });
    await rejected(missingTarget.service.start({ specId: "missing", createdBy: null }), { status: 404 });

    const missingCycle = makeService({ createNull: true, current: null });
    await rejected(missingCycle.service.start({ specId: "spec_1", createdBy: null }), { status: 404 });
  });

  it("handles run stage missing targets, runs and updates", async () => {
    const missing = makeService({ missingTarget: true });
    await rejected(missing.service.runStage({
        cycleId: "cycle_1",
        stage: "red",
        triggeredBy: null,
      }), { status: 404 });

    const complete = makeService({ cycle: { status: "complete" } });
    await rejected(complete.service.runStage({
        cycleId: "cycle_1",
        stage: "green",
        triggeredBy: null,
      }), { status: 409 });

    const abandoned = makeService({ cycle: { status: "abandoned" } });
    await rejected(abandoned.service.runStage({
        cycleId: "cycle_1",
        stage: "green",
        triggeredBy: null,
      }), { status: 409 });

    const badStage = makeService({ cycle: { status: "complete" } });
    expect(badStage).toBeDefined();
    const invalidStage = makeService({ cycle: { status: "red_expected" } });
    await rejected(invalidStage.service.runStage({
        cycleId: "cycle_1",
        stage: "green",
        triggeredBy: null,
      }), { status: 422 });

    const updateNull = makeService({ updateNull: true });
    await rejected(updateNull.service.runStage({
        cycleId: "cycle_1",
        stage: "red",
        triggeredBy: null,
      }), { status: 404 });
  });
});
