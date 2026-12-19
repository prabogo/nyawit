import {
  describeCancelledFlowStep,
  describeFlowFailure,
  describeSkippedStep,
  emptyE2eFlowRunProgress,
  flowProgressPercent,
  resolveFlowOutcome,
  stepStatusFromRun,
  type E2eFlowRun,
  type E2eFlowRunProgress,
  type E2eFlowRunStep,
  type E2eFlowStepRunStatus,
} from "./e2e-flow-model";
import type { E2eFlowRunStepInput, E2eFlowStoreApi } from "./e2e-flow-store";
import type { Run } from "./suite-model";
import type { RunService } from "./run-service";
import { envForEnvironment, mergeEnvLayers } from "./env-layers";
import {
  DEFAULT_ENVIRONMENT_KEY,
  normaliseEnvironmentKey,
} from "./environment";
import { createDynamicValueResolver, resolveEnvValues, type DynamicValueResolver } from "./dynamic-values";


export type E2eFlowRunRequest = {
  flowId: string;
  env?: Record<string, string>;
  environment?: string | null;
  triggeredBy: string | null;
};

export type E2eFlowRunServiceOptions = {
  store: E2eFlowStoreApi;
  suiteRuns: RunService;
  sleep?: (ms: number) => Promise<void>;
};

export type E2eFlowRunService = {
  run(request: E2eFlowRunRequest): Promise<E2eFlowRun | null>;
  running(flowId: string): boolean;
  cancel(flowId: string): Promise<boolean>;
  progress(flowId: string): E2eFlowRunProgress;
};

const PROGRESS_TTL_MS = 5 * 60_000;

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function createE2eFlowRunService(
  options: E2eFlowRunServiceOptions,
): E2eFlowRunService {
  const { store, suiteRuns } = options;
  const sleep = options.sleep ?? defaultSleep;

  const inFlight = new Map<string, Promise<E2eFlowRun | null>>();
  const progressByFlow = new Map<string, E2eFlowRunProgress>();
  const cancelRequests = new Set<string>();
  const currentStepByFlow = new Map<string, string>();
  const delayWaiters = new Map<string, () => void>();

  function patchProgress(
    flowId: string,
    patch: Partial<Omit<E2eFlowRunProgress, "flowId">>,
  ): void {
    const entry = progressByFlow.get(flowId);
    if (!entry) {
      return;
    }
    Object.assign(entry, patch, { updatedAt: new Date().toISOString() });
  }

  function finishProgress(flowId: string, completedSteps?: number): void {
    const entry = progressByFlow.get(flowId);
    if (!entry) {
      return;
    }
    const completed = Math.min(completedSteps ?? entry.totalSteps, entry.totalSteps);
    patchProgress(flowId, {
      status: "finished",
      completedSteps: completed,
      currentStep: null,
      percent: flowProgressPercent(completed, entry.totalSteps),
    });
  }

  function waitForDelay(flowId: string, ms: number): Promise<void> {
    if (cancelRequests.has(flowId)) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) {
          return;
        }
        settled = true;
        delayWaiters.delete(flowId);
        resolve();
      };
      delayWaiters.set(flowId, finish);
      void sleep(ms).then(finish);
    });
  }

  function requestStop(flowId: string): void {
    cancelRequests.add(flowId);
    delayWaiters.get(flowId)?.();
  }

  async function execute(
    request: E2eFlowRunRequest,
    target: NonNullable<Awaited<ReturnType<E2eFlowStoreApi["getRunTarget"]>>>,
  ): Promise<E2eFlowRun> {
    const resolver = createDynamicValueResolver();
    const environment =
      normaliseEnvironmentKey(request.environment ?? "") || DEFAULT_ENVIRONMENT_KEY;
    const env = resolveEnvValues(
      mergeEnvLayers({
        flow: envForEnvironment(
          target.flowEnv,
          target.flowEnvByEnvironment,
          environment,
        ),
        run: request.env,
      }),
      undefined,
      resolver,
    );

    const startedAt = new Date().toISOString();
    const startedAtMs = Date.now();
    const totalSteps = target.steps.length;

    progressByFlow.set(target.flowId, {
      flowId: target.flowId,
      status: "running",
      totalSteps,
      completedSteps: 0,
      currentStep: null,
      percent: 0,
      startedAt,
      updatedAt: startedAt,
    });

    const results: E2eFlowRunStepInput[] = [];

    let blocker: { ordinal: number; name: string } | null = null;
    let cancelledAt: { ordinal: number; name: string } | null = null;
    let cancelled = false;

    for (const [index, step] of target.steps.entries()) {
      if (cancelled || cancelRequests.has(target.flowId)) {
        cancelled = true;
        cancelledAt ??= { ordinal: step.ordinal, name: step.label };
        results.push({
          ordinal: step.ordinal,
          kind: step.kind,
          name: step.label,
          target: step.target,
          delaySeconds: step.delaySeconds,
          status: "skipped",
          durationMs: null,
          error: describeCancelledFlowStep(),
          suiteRunId: null,
        });
        patchProgress(target.flowId, {
          completedSteps: results.length,
          percent: flowProgressPercent(results.length, totalSteps),
          currentStep: null,
        });
        continue;
      }

      if (blocker) {
        results.push({
          ordinal: step.ordinal,
          kind: step.kind,
          name: step.label,
          target: step.target,
          delaySeconds: step.delaySeconds,
          status: "skipped",
          durationMs: null,
          error: describeSkippedStep(blocker),
          suiteRunId: null,
        });
        patchProgress(target.flowId, {
          completedSteps: results.length,
          percent: flowProgressPercent(results.length, totalSteps),
          currentStep: null,
        });
        continue;
      }

      if (index > 0 && step.delaySeconds > 0) {
        await waitForDelay(target.flowId, step.delaySeconds * 1000);
      }

      if (cancelRequests.has(target.flowId)) {
        cancelled = true;
        cancelledAt ??= { ordinal: step.ordinal, name: step.label };
        results.push({
          ordinal: step.ordinal,
          kind: step.kind,
          name: step.label,
          target: step.target,
          delaySeconds: step.delaySeconds,
          status: "skipped",
          durationMs: null,
          error: describeCancelledFlowStep(),
          suiteRunId: null,
        });
        patchProgress(target.flowId, {
          completedSteps: results.length,
          percent: flowProgressPercent(results.length, totalSteps),
          currentStep: null,
        });
        continue;
      }

      patchProgress(target.flowId, {
        currentStep: {
          ordinal: step.ordinal,
          name: step.label,
          target: step.target,
        },
      });

      if (step.specId) {
        currentStepByFlow.set(target.flowId, step.specId);
      }
      const outcome = await runStep(
        step,
        env,
        environment,
        request.triggeredBy,
        resolver,
      );
      currentStepByFlow.delete(target.flowId);
      results.push(outcome);

      if (outcome.status === "cancelled") {
        cancelled = true;
        cancelledAt = { ordinal: step.ordinal, name: step.label };
      } else if (outcome.status !== "passed") {
        blocker = { ordinal: step.ordinal, name: step.label };
      }

      patchProgress(target.flowId, {
        completedSteps: results.length,
        percent: flowProgressPercent(results.length, totalSteps),
        currentStep: null,
      });
    }

    const firstProblem = results.find(
      (step) => step.status !== "passed" && step.status !== "skipped",
    );
    const status = cancelled ? "cancelled" : resolveFlowOutcome(results);

    const error = cancelled
      ? cancelledAt
        ? `The flow was stopped at step ${cancelledAt.ordinal + 1} (${cancelledAt.name}) before it finished.`
        : "The flow was stopped before it finished."
      : firstProblem === undefined
        ? target.steps.length === 0
          ? "This flow has no steps, so there was nothing to execute."
          : null
        : describeFlowFailure({
            ordinal: firstProblem.ordinal,
            name: firstProblem.name,
            kind: firstProblem.kind,
            status: firstProblem.status,
            error: firstProblem.error,
          });

    const recorded = await store.recordRun({
      target,
      environment,
      triggeredBy: request.triggeredBy,
      startedAt,
      finishedAt: new Date().toISOString(),
      result: {
        status,
        env,
        durationMs: Date.now() - startedAtMs,
        failedStepName: cancelled
          ? (cancelledAt?.name ?? null)
          : (firstProblem?.name ?? null),
        error,
        metadata: {
          flow: target.flowKey,
          steps: target.steps.length,
          stepDelaySeconds: target.steps.map((step) => step.delaySeconds),
          cancelled,
          environment,
          envLayers: {
            flow: Object.keys(target.flowEnv).length,
            flowByEnvironment: Object.keys(target.flowEnvByEnvironment ?? {}).length,
            request: Object.keys(request.env ?? {}).length,
          },
        },
        steps: results,
      },
    });

    finishProgress(target.flowId);
    return recorded;
  }

  async function runStep(
    step: NonNullable<Awaited<ReturnType<E2eFlowStoreApi["getRunTarget"]>>>["steps"][number],
    env: Record<string, string>,
    environment: string,
    triggeredBy: string | null,
    resolver: DynamicValueResolver,
  ): Promise<E2eFlowRunStepInput> {
    const base = {
      ordinal: step.ordinal,
      kind: step.kind,
      name: step.label,
      target: step.target,
      delaySeconds: step.delaySeconds,
    };
    const startedAtMs = Date.now();

    if (!step.specId) {
      return {
        ...base,
        status: "errored",
        durationMs: 0,
        error: "The spec this step points at was deleted. Re-add it to the flow.",
        suiteRunId: null,
      };
    }

    const run: Run | null = await suiteRuns.run({
      specId: step.specId,
      env,
      environment,
      resolver,
      triggeredBy,
    });

    if (!run) {
      return {
        ...base,
        status: "errored",
        durationMs: Date.now() - startedAtMs,
        error: "The spec this step points at no longer exists.",
        suiteRunId: null,
      };
    }

    return {
      ...base,
      status: stepStatusFromRun(run.status),
      durationMs: run.durationMs ?? Date.now() - startedAtMs,
      error: describeRunStep(run),
      suiteRunId: run.id,
    };
  }

  return {
    running(flowId) {
      return inFlight.has(flowId);
    },

    async cancel(flowId) {
      if (!inFlight.has(flowId)) {
        return false;
      }
      requestStop(flowId);
      const specId = currentStepByFlow.get(flowId);
      if (specId) {
        await suiteRuns.cancel(specId);
      }
      return true;
    },

    progress(flowId) {
      const entry = progressByFlow.get(flowId);
      if (!entry) {
        return emptyE2eFlowRunProgress(flowId);
      }

      const updatedMs = entry.updatedAt ? Date.parse(entry.updatedAt) : 0;
      if (entry.status === "finished" && Date.now() - updatedMs > PROGRESS_TTL_MS) {
        progressByFlow.delete(flowId);
        return emptyE2eFlowRunProgress(flowId);
      }

      return {
        ...entry,
        currentStep: entry.currentStep ? { ...entry.currentStep } : null,
      };
    },

    async run(request) {
      const existing = inFlight.get(request.flowId);
      if (existing) {
        return existing;
      }

      cancelRequests.delete(request.flowId);
      currentStepByFlow.delete(request.flowId);

      const requestedAt = new Date().toISOString();
      progressByFlow.set(request.flowId, {
        flowId: request.flowId,
        status: "running",
        totalSteps: 0,
        completedSteps: 0,
        currentStep: null,
        percent: 0,
        startedAt: requestedAt,
        updatedAt: requestedAt,
      });

      const promise = (async () => {
        try {
          const target = await store.getRunTarget(request.flowId);
          if (!target) {
            progressByFlow.delete(request.flowId);
            return null;
          }
          return await execute(request, target);
        } catch (error) {
          finishProgress(request.flowId);
          throw error;
        }
      })();

      inFlight.set(request.flowId, promise);

      try {
        return await promise;
      } finally {
        if (inFlight.get(request.flowId) === promise) {
          inFlight.delete(request.flowId);
          cancelRequests.delete(request.flowId);
          currentStepByFlow.delete(request.flowId);
        }
      }
    },
  };
}

function describeRunStep(run: Run): string | null {
  if (run.status === "passed") {
    return null;
  }
  if (run.status === "cancelled") {
    return run.error ?? "The run was stopped before it finished.";
  }
  if (run.error) {
    return run.error;
  }
  if (run.failedTests > 0) {
    const which = run.failedTestName ? ` — "${run.failedTestName}"` : "";
    return `${run.failedTests} of ${run.totalTests} test${run.totalTests === 1 ? "" : "s"} failed${which}.`;
  }
  if (run.totalTests === 0) {
    return "The spec matched no tests, so nothing was asserted.";
  }
  return `The run ended as ${run.status}.`;
}

export type { E2eFlowRunStep, E2eFlowStepRunStatus };
