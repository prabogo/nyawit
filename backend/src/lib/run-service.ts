import {
  resolveRunOutcome,
  type CapturedScreenshot,
  type CapturedTrace,
  type Run,
  type RunStatus,
} from "./suite-model";
import type { RunTarget, SuiteStoreApi } from "./suite-store";
import {
  buildWorkspace,
  specArgument,
  type WorkspaceAsset,
} from "./workspace";
import type {
  Runner,
  RunnerRequest,
  RunnerResult,
} from "./runner";
import {
  baseUrlForEnvironment,
  envForEnvironment,
  mergeEnvLayers,
} from "./env-layers";
import {
  DEFAULT_ENVIRONMENT_KEY,
  normaliseEnvironmentKey,
} from "./environment";
import { resolveEnvValues, type DynamicValueResolver } from "./dynamic-values";
import {
  buildBundleFiles,
  buildEvidenceManifest,
  zipStore,
  type EvidenceService,
} from "./evidence";
import { runnerVersion } from "./suite-validation";
import { specSurfaceForMetadata } from "./contract-model";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";


export type RunRequest = {
  specId: string;
  env?: Record<string, string>;
  environment?: string | null;
  browser?: string | null;
  baseUrl?: string | null;
  resolver?: DynamicValueResolver;
  triggeredBy: string | null;
};

export type RunServiceOptions = {
  store: SuiteStoreApi;
  runner: Runner | null;
  timeoutMs: number;
  maxConcurrentRuns?: number;
  liveViewUrl?: string | null;
  loadAssets?: (ids: readonly string[]) => Promise<WorkspaceAsset[]>;
  evidence?: EvidenceService | null;
  evidenceDir?: string | null;
  redactEvidence?: boolean;
};

export type RunService = {
  run(request: RunRequest): Promise<Run | null>;
  running(specId: string): boolean;
  cancel(specId: string): Promise<boolean>;
  readonly runnerKind: "http" | "local" | "none";
  readonly liveViewUrl: string | null;
};

export function createRunService(
  options: RunServiceOptions,
): RunService {
  const { store, runner, timeoutMs } = options;
  const maxConcurrentRuns = Math.max(1, options.maxConcurrentRuns ?? 1);

  type AdmissionWaiter = { resolve: (admitted: boolean) => void };
  type Admission = { cancelled: boolean; waiter: AdmissionWaiter | null };

  const inFlight = new Map<
    string,
    { promise: Promise<Run | null>; runId: string; admission: Admission }
  >();

  let activeRunnerRuns = 0;
  const admissionQueue: AdmissionWaiter[] = [];

  async function acquireAdmission(admission: Admission): Promise<boolean> {
    if (admission.cancelled) {
      return false;
    }
    if (activeRunnerRuns < maxConcurrentRuns) {
      activeRunnerRuns += 1;
      return true;
    }
    return new Promise<boolean>((resolve) => {
      admission.waiter = { resolve };
      admissionQueue.push(admission.waiter);
    });
  }

  function releaseAdmission(): void {
    const next = admissionQueue.shift();
    if (next) {
      next.resolve(true);
    } else {
      activeRunnerRuns -= 1;
    }
  }

  function cancelledRunResult(error: string): RunnerResult {
    return {
      exitCode: null,
      output: "",
      report: {
        tests: [],
        missingTests: 0,
        browser: null,
        durationMs: null,
        screenshots: [],
        traceAttachments: [],
      },
      traces: [],
      timedOut: false,
      cancelled: true,
      error,
    };
  }

  async function finalize(run: Run): Promise<Run> {
    const evidence = options.evidence;
    if (!evidence?.enabled || !run.evidenceDigest) {
      return run;
    }

    const signed = evidence.signDigest(run.evidenceDigest);
    if (!signed) {
      return run;
    }

    const attested: Run = {
      ...run,
      evidenceSignature: signed.signature,
      evidenceKeyId: signed.keyId,
    };

    try {
      await store.attestEvidence(run.id, {
        signature: signed.signature,
        keyId: signed.keyId,
      });
    } catch (error) {
      console.warn(
        JSON.stringify({
          level: "warn",
          message: "evidence attestation failed",
          detail: error instanceof Error ? error.message : String(error),
          timestamp: new Date().toISOString(),
        }),
      );
    }

    if (options.evidenceDir) {
      try {
        await persistBundle(attested, options.evidenceDir, store);
      } catch (error) {
        console.warn(
          JSON.stringify({
            level: "warn",
            message: "evidence bundle write failed",
            detail: error instanceof Error ? error.message : String(error),
            timestamp: new Date().toISOString(),
          }),
        );
      }
    }

    return attested;
  }

  async function execute(
    request: RunRequest,
    target: RunTarget,
    runId: string,
    admission: Admission,
  ): Promise<Run> {
    const environment =
      normaliseEnvironmentKey(request.environment ?? "") || DEFAULT_ENVIRONMENT_KEY;
    const specSurface = specSurfaceForMetadata(target.specMetadata);
    const captureScreenshots = specSurface !== "api" && specSurface !== "graphql";
    const env = resolveEnvValues(
      mergeEnvLayers({
        suite: envForEnvironment(
          target.suiteEnv,
          target.suiteEnvByEnvironment,
          environment,
        ),
        spec: envForEnvironment(
          target.specEnv,
          target.specEnvByEnvironment,
          environment,
        ),
        run: request.env,
      }),
      undefined,
      request.resolver,
    );
    const envBaseUrl = env.BASE_URL?.trim();
    const suiteBaseUrl = baseUrlForEnvironment(
      target.suiteBaseUrl,
      target.suiteBaseUrlByEnvironment,
      environment,
    );
    const baseUrl =
      request.baseUrl ?? (envBaseUrl === "" ? null : envBaseUrl) ?? suiteBaseUrl;
    if (baseUrl) {
      env.BASE_URL = baseUrl;
    }
    const browser = request.browser ?? target.suiteBrowser;

    const assetIds = target.assetIds ?? [];
    let assets: WorkspaceAsset[] = [];
    if (assetIds.length > 0) {
      assets = options.loadAssets ? await options.loadAssets(assetIds) : [];
      const loaded = new Set(assets.map((asset) => asset.id));
      const missing = assetIds.filter((id) => !loaded.has(id));
      if (missing.length > 0) {
        return finalize(await store.recordRun({
          target,
          environment,
          triggeredBy: request.triggeredBy,
          startedAt: new Date().toISOString(),
          finishedAt: new Date().toISOString(),
          playwrightVersion: runnerVersion(),
          redact: options.redactEvidence ?? true,
          result: {
            status: "errored",
            exitCode: null,
            durationMs: 0,
            browser,
            baseUrl,
            env,
            error: `Missing asset file${missing.length === 1 ? "" : "s"}: ${missing.join(", ")}`,
            output: null,
            metadata: { runner: runner?.kind ?? "none", missingAssets: missing },
            screenshots: [],
            tests: [],
          },
        }));
      }
    }

    const runnerRequest: RunnerRequest = {
      runId,
      files: buildWorkspace({
        specPath: target.specPath,
        content: target.specContent,
        baseUrl,
        captureScreenshots,
        assets,
      }),
      spec: specArgument(target.specPath),
      env,
      browser,
      baseUrl,
      timeoutMs,
    };

    if (!runner) {
      const startedAt = new Date().toISOString();
      return finalize(await store.recordRun({
        target,
        environment,
        triggeredBy: request.triggeredBy,
        startedAt,
        finishedAt: new Date().toISOString(),
        playwrightVersion: runnerVersion(),
        redact: options.redactEvidence ?? true,
        result: {
          status: "unavailable",
          exitCode: null,
          durationMs: 0,
          browser,
          baseUrl,
          env,
          error:
            "No runner is configured. Set RUNNER_URL to a runner " +
            "service, or RUNNER_MODE=local with RUNNER_BIN for a local install.",
          output: null,
          metadata: { runner: "none" },
          screenshots: [],
          tests: [],
        },
      }));
    }

    const admitted = await acquireAdmission(admission);
    admission.waiter = null;
    const startedAt = new Date().toISOString();
    const startedAtMs = Date.now();
    let result: RunnerResult;

    if (!admitted || admission.cancelled) {
      if (admitted) {
        releaseAdmission();
      }
      result = cancelledRunResult("The run was cancelled before it started.");
    } else {
      try {
        result = await runner.execute(runnerRequest);
      } finally {
        releaseAdmission();
      }
    }

    const status = decideStatus(result);

    return finalize(await store.recordRun({
      target,
      environment,
      triggeredBy: request.triggeredBy,
      startedAt,
      finishedAt: new Date().toISOString(),
      playwrightVersion: runnerVersion(),
      redact: options.redactEvidence ?? true,
      result: {
        status,
        exitCode: result.exitCode,
        durationMs: result.report.durationMs ?? Date.now() - startedAtMs,
        browser: result.report.browser ?? browser,
        baseUrl,
        env,
        error: result.error,
        output: result.output.length > 0 ? result.output : null,
        metadata: {
          runner: runner.kind,
          spec: target.specPath,
          suite: target.suiteKey,
          missingTests: result.report.missingTests,
          timeoutMs,
          cancelled: result.cancelled,
        },
        screenshots: capScreenshots(result.report.screenshots),
        traces: capTraces(result.traces ?? []),
        tests: result.report.tests,
      },
    }));
  }

  return {
    runnerKind: runner?.kind ?? "none",
    liveViewUrl: options.liveViewUrl ?? null,

    running(specId) {
      return inFlight.has(specId);
    },

    async cancel(specId) {
      const entry = inFlight.get(specId);
      if (!entry) {
        return false;
      }
      entry.admission.cancelled = true;
      if (entry.admission.waiter) {
        const index = admissionQueue.indexOf(entry.admission.waiter);
        if (index >= 0) {
          admissionQueue.splice(index, 1);
        }
        const waiter = entry.admission.waiter;
        entry.admission.waiter = null;
        waiter.resolve(false);
        return true;
      }
      if (!runner?.cancel) {
        return false;
      }
      return runner.cancel(entry.runId);
    },

    async run(request) {
      const existing = inFlight.get(request.specId);
      if (existing) {
        return existing.promise;
      }

      const runId = `run_${crypto.randomUUID()}`;
      const admission: Admission = { cancelled: false, waiter: null };

      const promise = (async () => {
        const target = await store.getRunTarget(request.specId);
        if (!target) {
          return null;
        }
        return execute(request, target, runId, admission);
      })();

      const entry = { promise, runId, admission };
      inFlight.set(request.specId, entry);

      try {
        return await promise;
      } finally {
        if (inFlight.get(request.specId) === entry) {
          inFlight.delete(request.specId);
        }
      }
    },
  };
}

const MAX_SCREENSHOTS = Number(process.env.RUNNER_MAX_SCREENSHOTS ?? 160);
const MAX_SCREENSHOT_BYTES = Number(
  process.env.RUNNER_MAX_SCREENSHOT_BYTES ?? 60 * 1024 * 1024,
);
const MAX_TRACES = Number(process.env.RUNNER_MAX_TRACES ?? 20);
const MAX_TRACE_BYTES = Number(
  process.env.RUNNER_MAX_TRACE_BYTES ?? 30 * 1024 * 1024,
);

function capTraces(traces: readonly CapturedTrace[]): CapturedTrace[] {
  const out: CapturedTrace[] = [];
  let bytes = 0;

  for (const trace of traces) {
    const size =
      trace.byteSize > 0
        ? trace.byteSize
        : Math.floor((trace.dataBase64.length * 3) / 4);
    if (out.length >= MAX_TRACES || bytes + size > MAX_TRACE_BYTES) {
      break;
    }
    out.push(trace);
    bytes += size;
  }

  return out;
}

function capScreenshots(
  screenshots: readonly CapturedScreenshot[],
): CapturedScreenshot[] {
  const out: CapturedScreenshot[] = [];
  let bytes = 0;

  for (const screenshot of screenshots) {
    const size =
      screenshot.byteSize > 0
        ? screenshot.byteSize
        : Math.floor((screenshot.dataBase64.length * 3) / 4);
    if (out.length >= MAX_SCREENSHOTS || bytes + size > MAX_SCREENSHOT_BYTES) {
      break;
    }
    out.push(screenshot);
    bytes += size;
  }

  return out;
}

function decideStatus(result: RunnerResult): RunStatus {
  if (result.cancelled) {
    return "cancelled";
  }

  const totalTests = result.report.tests.length;
  const failedTests = result.report.tests.filter((test) => test.state === "failed").length;

  if (result.timedOut || totalTests === 0) {
    return "errored";
  }

  return resolveRunOutcome({
    exitCode: result.exitCode,
    failedTests,
    totalTests,
    timedOut: false,
  });
}

async function persistBundle(
  run: Run,
  dir: string,
  store: SuiteStoreApi,
): Promise<void> {
  const manifest = buildEvidenceManifest(run);
  const screenshots = await store.getRunScreenshotsData(run.id);
  const traces = await store.getRunTracesData(run.id);
  const files = buildBundleFiles(
    run,
    manifest,
    screenshots.map((shot) => ({
      id: shot.id,
      contentType: shot.contentType,
      data: Buffer.from(shot.dataBase64, "base64"),
    })),
    traces.map((trace) => ({
      id: trace.id,
      fileName: trace.fileName,
      contentType: trace.contentType,
      data: Buffer.from(trace.dataBase64, "base64"),
    })),
  );
  const zip = zipStore(files);
  const target = join(dir, run.id);
  mkdirSync(target, { recursive: true });
  writeFileSync(join(target, `${run.evidenceDigest}.zip`), zip);
}
