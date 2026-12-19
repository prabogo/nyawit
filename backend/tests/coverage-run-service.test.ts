import { describe, expect, it, mock } from "bun:test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createRunService } from "../src/lib/run-service";
import type { EvidenceService } from "../src/lib/evidence";
import type { Runner, RunnerRequest, RunnerResult } from "../src/lib/runner";
import type {
  CapturedConsoleMessage,
  CapturedScreenshot,
  CapturedTrace,
  HttpCall,
  Run,
  RunStatus,
  RunTestState,
} from "../src/lib/suite-model";
import type { RunTarget as StoreRunTarget } from "../src/lib/suite-store";

type InputTest = {
  title: string;
  fullTitle: string | null;
  state: RunTestState;
  durationMs: number | null;
  errorMessage: string | null;
  errorStack: string | null;
  requests: HttpCall[];
  console?: CapturedConsoleMessage[];
};

type InputTrace = CapturedTrace;
type InputScreenshot = CapturedScreenshot;

type RunRecordInput = {
  target: {
    specId: string;
    specName: string;
    specPath: string;
    suiteId: string;
    suiteKey: string;
    specVersion: number | null;
  };
  triggeredBy: string | null;
  startedAt: string;
  finishedAt: string;
  playwrightVersion?: string | null;
  result: {
    status: RunStatus;
    exitCode: number | null;
    durationMs: number;
    browser: string | null;
    baseUrl: string | null;
    env: Record<string, string>;
    error: string | null;
    output: string | null;
    metadata: Record<string, unknown>;
    screenshots?: readonly InputScreenshot[];
    traces?: readonly InputTrace[];
    tests: readonly InputTest[];
  };
};

function target(overrides: Record<string, unknown> = {}): StoreRunTarget {
  return {
    specId: "spec_1",
    specName: "Spec",
    specPath: "e2e/spec.spec.ts",
    specContent: "test('x', () => {})",
    specEnv: {},
    specEnvByEnvironment: {},
    specVersion: 1,
    specStage: "green",
    suiteId: "suite_1",
    suiteKey: "demo",
    suiteBaseUrl: null,
    suiteBaseUrlByEnvironment: {},
    suiteBrowser: "chromium",
    suiteEnv: {},
    suiteEnvByEnvironment: {},
    assetIds: [],
    ...overrides,
  } as unknown as StoreRunTarget;
}

function runnerResult(overrides: Partial<RunnerResult> = {}): RunnerResult {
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
    ...overrides,
  };
}

function buildRun(input: RunRecordInput, overrides: Partial<Run> = {}): Run {
  const result = input.result;
  return {
    id: "run_1",
    specId: input.target.specId,
    specName: input.target.specName,
    specPath: input.target.specPath,
    suiteId: input.target.suiteId,
    suiteKey: input.target.suiteKey,
    status: result.status,
    stage: "green",
    expectation: "met",
    browser: result.browser,
    totalTests: result.tests.length,
    passedTests: result.tests.filter((t) => t.state === "passed").length,
    failedTests: result.tests.filter((t) => t.state === "failed").length,
    pendingTests: 0,
    durationMs: result.durationMs,
    failedTestName: null,
    triggeredBy: input.triggeredBy,
    startedAt: input.startedAt,
    finishedAt: input.finishedAt,
    createdAt: input.finishedAt,
    specVersion: input.target.specVersion ?? 1,
    playwrightVersion: input.playwrightVersion ?? null,
    evidenceDigest: "digest-1",
    evidenceSignature: null,
    evidenceKeyId: null,
    evidenceFrozenAt: null,
    baseUrl: result.baseUrl,
    env: result.env,
    exitCode: result.exitCode,
    error: result.error,
    output: result.output,
    metadata: result.metadata,
    screenshots: (result.screenshots ?? []).map((shot, index) => ({
      id: `shot_${index}`,
      ordinal: index,
      phase: shot.phase,
      command: shot.command,
      title: null,
      titlePath: shot.titlePath,
      contentType: shot.contentType,
      width: shot.width,
      height: shot.height,
      byteSize: shot.byteSize,
      sha256: null,
      capturedAt: shot.capturedAt,
    })),
    tests: result.tests.map((test, index) => ({
      id: `test_${index}`,
      ordinal: index,
      title: test.title,
      fullTitle: test.fullTitle,
      state: test.state,
      durationMs: test.durationMs,
      errorMessage: test.errorMessage,
      errorStack: test.errorStack,
      requests: test.requests,
      screenshots: [],
      console: test.console,
    })),
    traces: (result.traces ?? []).map((trace, index) => ({
      id: `trace_${index}`,
      title: trace.title,
      titlePath: trace.titlePath,
      ordinal: index,
      fileName: trace.fileName,
      contentType: trace.contentType,
      byteSize: trace.byteSize,
      sha256: null,
      capturedAt: trace.capturedAt,
    })),
    ...overrides,
  };
}

function makeStore(options: {
  target?: StoreRunTarget | null;
  getRun?: (id: string) => Promise<Run | null>;
  listRuns?: (filters: unknown) => Promise<Run[]>;
  attestEvidence?: (id: string, attestation: unknown) => Promise<void>;
  screenshots?: Array<{ id: string; contentType: string; dataBase64: string }>;
  traces?: Array<{ id: string; fileName: string; contentType: string; dataBase64: string }>;
  screenshotError?: unknown;
  recordRun?: (input: RunRecordInput) => Promise<Run>;
} = {}) {
  const records: RunRecordInput[] = [];
  const attestations: Array<{ id: string; attestation: unknown }> = [];
  const store = {
    getRunTarget: async () => (options.target === undefined ? target() : options.target),
    recordRun: async (input: RunRecordInput) => {
      records.push(input);
      if (options.recordRun) return options.recordRun(input);
      return buildRun(input);
    },
    getRun: async (id: string) => (options.getRun ? options.getRun(id) : null),
    listRuns: async (filters: unknown) => (options.listRuns ? options.listRuns(filters) : []),
    attestEvidence: async (id: string, attestation: unknown) => {
      attestations.push({ id, attestation });
      if (options.attestEvidence) await options.attestEvidence(id, attestation);
    },
    getRunScreenshotsData: async () => {
      if (options.screenshotError !== undefined) {
        const failure = options.screenshotError;
        throw failure as Error;
      }
      return options.screenshots ?? [];
    },
    getRunTracesData: async () => options.traces ?? [],
  } as never;
  return { store, records, attestations };
}

function evidence(overrides: Partial<EvidenceService> = {}): EvidenceService {
  return {
    enabled: true,
    keyId: "kid",
    algorithm: "ed25519",
    signDigest: (digest: string) => ({
      signature: `sig-${digest}`,
      keyId: "kid",
      algorithm: "ed25519",
    }),
    verifyDigest: () => true,
    publicKeyPem: () => null,
    ...overrides,
  };
}

const okRunner = (requests?: RunnerRequest[]): Runner => ({
  kind: "http",
  async execute(request) {
    requests?.push(request);
    return runnerResult();
  },
});

describe("run service finalization and evidence", () => {
  it("signs, attests, warns on attestation failure and persists a bundle", async () => {
    const dir = mkdtempSync(join(tmpdir(), "nyawit-bundle-"));
    const { store, attestations } = makeStore({
      attestEvidence: async () => {
        throw new Error("attest failed");
      },
      screenshots: [
        { id: "shot_1", contentType: "image/png", dataBase64: Buffer.from([1, 2, 3]).toString("base64") },
      ],
      traces: [
        { id: "trace_1", fileName: "trace.zip", contentType: "application/zip", dataBase64: Buffer.from("trace").toString("base64") },
      ],
    });
    try {
      const service = createRunService({
        store,
        runner: okRunner(),
        timeoutMs: 1000,
        evidence: evidence(),
        evidenceDir: dir,
      });
      const run = await service.run({ specId: "spec_1", triggeredBy: "user" });
      expect(run?.evidenceSignature).toBe("sig-digest-1");
      expect(run?.evidenceKeyId).toBe("kid");
      expect(attestations).toHaveLength(1);
      expect(existsSync(join(dir, "run_1", "digest-1.zip"))).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("skips unsigned evidence and warns when writing the bundle fails", async () => {
    const { store } = makeStore();
    const unsigned = createRunService({
      store,
      runner: okRunner(),
      timeoutMs: 1000,
      evidence: evidence({ signDigest: () => null }),
    });
    const plain = await unsigned.run({ specId: "spec_1", triggeredBy: null });
    expect(plain?.evidenceSignature).toBeNull();

    const dir = mkdtempSync(join(tmpdir(), "nyawit-bundle-bad-"));
    const file = join(dir, "not-a-dir");
    writeFileSync(file, "x");
    try {
      const failing = createRunService({
        store: makeStore({
          screenshotError: "disk unavailable",
          attestEvidence: async () => {},
        }).store,
        runner: okRunner(),
        timeoutMs: 1000,
        evidence: evidence(),
        evidenceDir: dir,
      });
      const failedBundle = await failing.run({ specId: "spec_1", triggeredBy: null });
      expect(failedBundle?.evidenceSignature).toBe("sig-digest-1");

      const writeFail = createRunService({
        store,
        runner: okRunner(),
        timeoutMs: 1000,
        evidence: evidence(),
        evidenceDir: file,
      });
      const failedWrite = await writeFail.run({ specId: "spec_1", triggeredBy: null });
      expect(failedWrite?.evidenceSignature).toBe("sig-digest-1");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("run service assets", () => {
  it("records missing assets and passes loaded assets into the workspace", async () => {
    const requests: RunnerRequest[] = [];
    const missingStore = makeStore({
      target: target({ assetIds: ["a1", "a2"] }),
    });
    const missing = createRunService({
      store: missingStore.store,
      runner: okRunner(requests),
      timeoutMs: 1000,
      loadAssets: async () => [{ id: "a1", fileName: "a.txt", dataBase64: "QQ==" }],
    });
    const missingRun = await missing.run({ specId: "spec_1", triggeredBy: null });
    expect(missingRun?.status).toBe("errored");
    expect(missingStore.records[0]!.result.error).toBe("Missing asset file: a2");
    expect(missingStore.records[0]!.result.metadata.missingAssets).toEqual(["a2"]);

    const pluralStore = makeStore({
      target: target({ assetIds: ["a1", "a2"] }),
    });
    const plural = createRunService({
      store: pluralStore.store,
      runner: okRunner(requests),
      timeoutMs: 1000,
    });
    await plural.run({ specId: "spec_1", triggeredBy: null });
    expect(pluralStore.records[0]!.result.error).toBe("Missing asset files: a1, a2");

    const okStore = makeStore({
      target: target({ assetIds: ["a1"] }),
    });
    const ok = createRunService({
      store: okStore.store,
      runner: okRunner(requests),
      timeoutMs: 1000,
      loadAssets: async () => [{ id: "a1", fileName: "a.txt", dataBase64: "QQ==" }],
    });
    await ok.run({ specId: "spec_1", triggeredBy: null });
    expect(requests).toHaveLength(1);
    expect(requests[0]!.files.some((file) => file.path.includes("qa-assets/a1-a.txt.b64"))).toBe(true);
  });
});

describe("run service screenshot capture", () => {
  it("disables screenshot capture for API and GraphQL specs", async () => {
    const requests: RunnerRequest[] = [];
    for (const specMetadata of [{ builder: "api" }, { builder: "graphql" }]) {
      const { store } = makeStore({ target: target({ specMetadata }) });
      const service = createRunService({
        store,
        runner: okRunner(requests),
        timeoutMs: 1000,
      });
      await service.run({ specId: "spec_1", triggeredBy: null });
      const fixture = requests.at(-1)!.files.find((file) => file.path === "qa/fixture.ts");
      expect(fixture?.content).toContain("const CAPTURE_SHOTS = false");
    }
  });

  it("keeps screenshot capture for UI and custom specs", async () => {
    const requests: RunnerRequest[] = [];
    for (const specMetadata of [{ builder: "ui-scenario" }, { owner: "qa" }]) {
      const { store } = makeStore({ target: target({ specMetadata }) });
      const service = createRunService({
        store,
        runner: okRunner(requests),
        timeoutMs: 1000,
      });
      await service.run({ specId: "spec_1", triggeredBy: null });
      const fixture = requests.at(-1)!.files.find((file) => file.path === "qa/fixture.ts");
      expect(fixture?.content).toContain("const CAPTURE_SHOTS = true");
    }
  });
});

describe("run service admission, cancellation and limits", () => {
  it("handles cancellation before admission and after admission", async () => {
    let releaseAssets!: () => void;
    const assetGate = new Promise<void>((resolve) => {
      releaseAssets = resolve;
    });
    const requests: RunnerRequest[] = [];
    const runner: Runner = {
      kind: "http",
      async execute(request) {
        requests.push(request);
        return runnerResult();
      },
    };
    const { store, records } = makeStore({
      target: target({ assetIds: ["a1"] }),
    });
    const service = createRunService({
      store,
      runner,
      timeoutMs: 1000,
      loadAssets: async () => {
        await assetGate;
        return [{ id: "a1", fileName: "a.txt", dataBase64: "QQ==" }];
      },
    });
    const pending = service.run({ specId: "spec_1", triggeredBy: null });
    await Bun.sleep(2);
    expect(service.running("spec_1")).toBe(true);
    expect(await service.cancel("spec_1")).toBe(false);
    releaseAssets();
    const beforeStart = await pending;
    expect(beforeStart?.status).toBe("cancelled");
    expect(records[0]!.result.error).toBe("The run was cancelled before it started.");
    expect(requests).toHaveLength(0);
    expect(service.running("spec_1")).toBe(false);

    const lateStore = makeStore();
    const late = createRunService({
      store: lateStore.store,
      runner,
      timeoutMs: 1000,
    });
    const originalToISO = Object.getOwnPropertyDescriptor(
      Date.prototype,
      "toISOString",
    )!.value as (this: Date) => string;
    let calls = 0;
    Date.prototype.toISOString = function patched(this: Date) {
      if (calls === 0) {
        calls += 1;
        void late.cancel("spec_1");
      }
      return originalToISO.call(this);
    };
    try {
      const afterAdmission = await late.run({ specId: "spec_1", triggeredBy: null });
      expect(afterAdmission?.status).toBe("cancelled");
      expect(lateStore.records[0]!.result.error).toBe(
        "The run was cancelled before it started.",
      );
      expect(requests).toHaveLength(0);
    } finally {
      Date.prototype.toISOString = originalToISO;
    }
  });

  it("returns runner details, handles no runner and missing targets", async () => {
    const noRunnerStore = makeStore();
    const noRunner = createRunService({
      store: noRunnerStore.store,
      runner: null,
      timeoutMs: 1000,
      liveViewUrl: "https://live.test",
    });
    expect(noRunner.runnerKind).toBe("none");
    expect(noRunner.liveViewUrl).toBe("https://live.test");
    const unavailable = await noRunner.run({ specId: "spec_1", triggeredBy: null });
    expect(unavailable?.status).toBe("unavailable");
    expect(noRunnerStore.records[0]!.result.error).toContain("No runner is configured");

    const missingStore = makeStore({ target: null });
    const missing = createRunService({
      store: missingStore.store,
      runner: okRunner(),
      timeoutMs: 1000,
    });
    expect(await missing.run({ specId: "missing", triggeredBy: null })).toBeNull();
    expect(await missing.cancel("missing")).toBe(false);
  });

  it("caps stored traces and screenshots by byte size", async () => {
    const { store, records } = makeStore();
    const service = createRunService({
      store,
      runner: {
        kind: "http",
        async execute() {
          return runnerResult({
            report: {
              tests: runnerResult().report.tests,
              missingTests: 0,
              browser: "chromium",
              durationMs: 5,
              screenshots: [
                {
                  phase: "step",
                  command: null,
                  titlePath: [],
                  contentType: "image/png",
                  width: null,
                  height: null,
                  byteSize: 0,
                  dataBase64: "aGVsbG8=",
                  capturedAt: null,
                },
                {
                  phase: "step",
                  command: null,
                  titlePath: [],
                  contentType: "image/png",
                  width: null,
                  height: null,
                  byteSize: 70_000_000,
                  dataBase64: "",
                  capturedAt: null,
                },
              ],
              traceAttachments: [],
            },
            traces: [
              {
                title: null,
                titlePath: [],
                fileName: "trace.zip",
                contentType: "application/zip",
                byteSize: 0,
                dataBase64: "aGVsbG8=",
                capturedAt: null,
              },
              {
                title: null,
                titlePath: [],
                fileName: "trace.zip",
                contentType: "application/zip",
                byteSize: 40_000_000,
                dataBase64: "",
                capturedAt: null,
              },
            ],
          });
        },
      },
      timeoutMs: 1000,
    });
    await service.run({ specId: "spec_1", triggeredBy: null });
    expect(records[0]!.result.screenshots).toHaveLength(1);
    expect(records[0]!.result.traces).toHaveLength(1);
  });

  it("reuses an in-flight promise and supports cancellation forwarding", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let executeStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      executeStarted = resolve;
    });
    const cancel = mock(async () => true);
    const execute = mock(async () => {
      executeStarted();
      await gate;
      return runnerResult();
    });
    const { store } = makeStore();
    const service = createRunService({
      store,
      runner: { kind: "http", execute, cancel },
      timeoutMs: 1000,
    });
    const first = service.run({ specId: "spec_1", triggeredBy: null });
    await started;
    const second = service.run({ specId: "spec_1", triggeredBy: null });
    expect(await service.cancel("spec_1")).toBe(true);
    expect(cancel).toHaveBeenCalledTimes(1);
    release();
    expect(await Promise.all([first, second])).toHaveLength(2);
    expect(execute).toHaveBeenCalledTimes(1);
  });
});
