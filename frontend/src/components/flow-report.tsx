import Link from "next/link";

import type { Run } from "@/lib/backend";
import type { E2eFlowRun, E2eFlowRunStatus, E2eFlowStepRunStatus } from "@/lib/flow-api";
import {
  describeFlowFailure,
  describeStepProgress,
  formatFlowDuration,
  flowStepKindLabel,
  FALLBACK_E2E_FLOW_CATALOG,
  type E2eFlowCatalogOptions,
} from "@/lib/flows";
import { runShowsScreenshots } from "@/lib/suite";
import { Card as UiCard, CardBody, CardHeader, CardTitle } from "./ui";
import { EnvTable } from "./env-display";
import { FlowStepStatusBadge } from "./flow-badges";
import { ScreenshotGallery } from "./screenshots";
import { ConsoleMessages, TraceList } from "./suites";

export function FlowRunReport({
  run,
  catalog = FALLBACK_E2E_FLOW_CATALOG,
  stepRuns = {},
}: {
  run: E2eFlowRun;
  catalog?: E2eFlowCatalogOptions;
  stepRuns?: Record<string, Run | null>;
}) {
  const reason = describeFlowFailure(run);
  const tone = reasonTone(run.status);

  return (
    <div className="space-y-6">
      {reason ? (
        <div
          className={`rounded-2xl border p-4 ${
            tone === "muted"
              ? "border-neutral-200 bg-neutral-50 dark:border-neutral-800 dark:bg-neutral-900/40"
              : "border-warning-200 bg-warning-50 dark:border-warning-900/60 dark:bg-warning-900/20"
          }`}
        >
          <p
            className={`text-sm font-medium ${
              tone === "muted"
                ? "text-neutral-700 dark:text-neutral-300"
                : "text-warning-800 dark:text-warning-200"
            }`}
          >
            {reasonTitle(run.status)}
          </p>
          <p
            className={`mt-1 whitespace-pre-wrap text-sm ${
              tone === "muted"
                ? "text-neutral-600 dark:text-neutral-400"
                : "text-warning-700 dark:text-warning-300"
            }`}
          >
            {reason}
          </p>
        </div>
      ) : (
        <div className="rounded-2xl border border-success-200 bg-success-50 p-4 dark:border-success-900/60 dark:bg-success-900/20">
          <p className="text-sm font-medium text-success-800 dark:text-success-200">
            Every step passed
          </p>
          <p className="mt-1 text-sm text-success-700 dark:text-success-300">
            All {run.totalSteps} step{run.totalSteps === 1 ? "" : "s"} ran and
            answered as expected.
          </p>
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-4">
        <Stat label="Steps" value={describeStepProgress(run)} />
        <Stat label="Passed" value={String(run.passedSteps)} />
        <Stat
          label="Not passed"
          value={String(run.failedSteps)}
          tone={run.failedSteps > 0 ? "bad" : undefined}
        />
        <Stat label="Duration" value={formatFlowDuration(run.durationMs)} />
      </div>

      <section>
        <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
          Steps
        </h2>

        {run.steps.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-neutral-300 bg-neutral-50 p-6 text-center text-sm text-neutral-600 dark:border-neutral-700 dark:bg-neutral-900/40 dark:text-neutral-400">
            This run recorded no steps.
          </p>
        ) : (
          <ol className="space-y-3">
            {run.steps.map((step) => {
              const stepRun = step.suiteRunId ? stepRuns[step.suiteRunId] ?? null : null;
              const stepConsole = (stepRun?.tests ?? []).flatMap(
                (test) => test.console ?? [],
              );
              const stepTraces = stepRun
                ? [
                    ...new Map(
                      [
                        ...(stepRun.traces ?? []),
                        ...(stepRun.tests ?? []).flatMap((test) => test.traces ?? []),
                      ].map((trace) => [trace.id, trace]),
                    ).values(),
                  ]
                : [];

              return (
                <li
                  key={step.id}
                  className={`rounded-2xl border p-4 ${
                    step.status === "skipped" || step.status === "cancelled"
                      ? "border-neutral-200 bg-neutral-50/60 dark:border-neutral-800 dark:bg-neutral-900/30"
                      : "border-neutral-200 bg-white dark:border-neutral-800 dark:bg-neutral-900"
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="flex items-center gap-2 text-sm font-medium text-neutral-900 dark:text-neutral-100">
                        <span className="tabular-nums text-neutral-400 dark:text-neutral-500">
                          {step.ordinal + 1}.
                        </span>
                        <span className="truncate">{step.name}</span>
                      </p>
                      <p className="mt-1 font-mono text-xs text-neutral-500 dark:text-neutral-400">
                        {flowStepKindLabel(step.kind, catalog)}
                        {step.target ? ` · ${step.target}` : ""}
                        {step.ordinal > 0 && step.delaySeconds > 0
                          ? ` · waits ${formatFlowDuration(step.delaySeconds * 1000)}`
                          : ""}
                      </p>
                    </div>

                    <div className="flex items-center gap-2">
                      <span className="tabular-nums text-xs text-neutral-500 dark:text-neutral-400">
                        {formatFlowDuration(step.durationMs)}
                      </span>
                      <FlowStepStatusBadge status={step.status} catalog={catalog} />
                    </div>
                  </div>

                  {step.error ? (
                    <p
                      className={`mt-3 whitespace-pre-wrap rounded-lg p-3 text-xs ${
                        step.status === "skipped" || step.status === "cancelled"
                          ? "bg-neutral-100 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-400"
                          : "bg-warning-50 text-warning-700 dark:bg-warning-900/20 dark:text-warning-300"
                      }`}
                    >
                      {step.error}
                    </p>
                  ) : null}

                  {stepRun &&
                  runShowsScreenshots(stepRun) &&
                  (stepRun.screenshots?.length ?? 0) > 0 ? (
                    <div className="mt-3">
                      <ScreenshotGallery
                        runId={stepRun.id}
                        screenshots={stepRun.screenshots}
                        title="Visual evidence"
                      />
                    </div>
                  ) : null}

                  {stepConsole.length > 0 ? (
                    <div className="mt-3">
                      <ConsoleMessages messages={stepConsole} />
                    </div>
                  ) : null}

                  {stepRun && stepTraces.length > 0 ? (
                    <div className="mt-3">
                      <TraceList runId={stepRun.id} traces={stepTraces} />
                    </div>
                  ) : null}

                  <div className="mt-3 flex flex-wrap gap-2">
                    {step.suiteRunId ? (
                      <Link
                        href={`/dashboard/runs/${encodeURIComponent(step.suiteRunId)}`}
                        className="text-xs text-primary-600 hover:underline dark:text-primary-400"
                      >
                        Open the run report →
                      </Link>
                    ) : null}
                    </div>
                </li>
              );
            })}
          </ol>
        )}
      </section>

      <UiCard variant="filled">
        <CardHeader>
          <CardTitle className="text-sm font-medium text-neutral-600 dark:text-neutral-300">
            Run detail
          </CardTitle>
        </CardHeader>
        <CardBody className="space-y-1 text-xs text-neutral-500 dark:text-neutral-400">
          <p>
            Flow:{" "}
            <span className="font-mono">{run.flowKey ?? "(deleted flow)"}</span>
            {run.flowName ? ` · ${run.flowName}` : ""}
          </p>
          <p>
            Steps: {run.totalSteps} total · {run.passedSteps} passed ·{" "}
            {run.failedSteps} not passed · {run.skippedSteps} skipped
          </p>
          <p>
            Started:{" "}
            {run.startedAt ? new Date(run.startedAt).toLocaleString() : "unknown"}
          </p>
          <p>
            Finished:{" "}
            {run.finishedAt ? new Date(run.finishedAt).toLocaleString() : "unknown"}
          </p>
          <p>Triggered by: {run.triggeredBy ?? "unknown"}</p>
        </CardBody>
      </UiCard>

      {Object.keys(run.env).length > 0 ? (
        <details>
          <summary className="cursor-pointer text-sm font-medium text-neutral-700 hover:underline dark:text-neutral-300">
            Env the flow ran with
          </summary>
          <div className="mt-3">
            <EnvTable env={run.env} />
          </div>
        </details>
      ) : null}
    </div>
  );
}

function Stat({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone?: "ok" | "bad";
}) {
  return (
    <div className="rounded-xl border border-neutral-200 bg-white p-3 dark:border-neutral-800 dark:bg-neutral-900">
      <p className="text-xs uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
        {label}
      </p>
      <p
        className={`mt-1 text-sm font-medium ${
          tone === "ok"
            ? "text-success-700 dark:text-success-400"
            : tone === "bad"
              ? "text-error-700 dark:text-error-400"
              : "text-neutral-900 dark:text-neutral-100"
        }`}
      >
        {value}
      </p>
    </div>
  );
}

function reasonTitle(status: E2eFlowRunStatus): string {
  switch (status) {
    case "failed":
      return "The flow failed";
    case "errored":
      return "A step could not be read";
    case "unavailable":
      return "A step could not execute";
    case "cancelled":
      return "The flow was stopped";
    default:
      return "The flow did not pass";
  }
}

function reasonTone(status: E2eFlowRunStatus): "muted" | "warn" {
  return status === "unavailable" || status === "cancelled" ? "muted" : "warn";
}

export type { E2eFlowStepRunStatus };
