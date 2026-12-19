"use client";

import { useEffect, useState } from "react";
import { useFormStatus } from "react-dom";

import type { E2eFlowRunProgress } from "@/lib/flow-api";
import {
  describeFlowRunProgress,
  describeFlowStepProgress,
  formatElapsedClock,
} from "@/lib/flows";
import {
  DEFAULT_ENVIRONMENTS,
  defaultEnvironmentKey,
  type Environment,
} from "@/lib/environment";
import { LiveBrowserPanel } from "./live-browser-panel";
import { StopRunButton } from "./stop-run-button";
import { Button, Spinner } from "./ui";

export function RunFlowButton({
  action,
  flowId,
  ready,
  reason,
  stepCount,
  liveViewUrl = null,
  environments: environmentList,
}: {
  action: (formData: FormData) => Promise<void>;
  flowId: string;
  ready: boolean;
  reason: string | null;
  stepCount: number;
  liveViewUrl?: string | null;
  environments?: readonly Environment[];
}) {
  const environments = environmentList ?? DEFAULT_ENVIRONMENTS;
  return (
    <form action={action} className="w-full">
      <input type="hidden" name="flowId" value={flowId} />
      <RunBody
        flowId={flowId}
        ready={ready}
        reason={reason}
        stepCount={stepCount}
        liveViewUrl={liveViewUrl}
        environments={environments}
      />
    </form>
  );
}

function RunBody({
  flowId,
  ready,
  reason,
  stepCount,
  liveViewUrl,
  environments,
}: {
  flowId: string;
  ready: boolean;
  reason: string | null;
  stepCount: number;
  liveViewUrl: string | null;
  environments: readonly Environment[];
}) {
  const { pending } = useFormStatus();

  return (
    <div
      className={`grid w-full gap-4 ${
        liveViewUrl
          ? "lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] lg:items-start"
          : ""
      }`}
    >
      <div className="flex flex-col items-start gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <EnvironmentSelect environments={environments} />
          <RunSubmitButton ready={ready} />
          {pending ? (
            <StopRunButton
              endpoint={`/dashboard/flows/${encodeURIComponent(flowId)}/stop`}
            />
          ) : null}
          <RunHint ready={ready} reason={reason} stepCount={stepCount} />
        </div>
        {pending ? <RunProgressPanel flowId={flowId} /> : null}
      </div>

      <LiveBrowserPanel
        url={liveViewUrl}
        idleHint="The running step appears here while the flow is in flight."
      />
    </div>
  );
}

function EnvironmentSelect({
  environments,
}: {
  environments: readonly Environment[];
}) {
  return (
    <label className="flex items-center gap-2 text-xs text-neutral-500 dark:text-neutral-400">
      Environment
      <select
        name="environment"
        defaultValue={defaultEnvironmentKey(environments)}
        className="rounded-lg border border-neutral-300 bg-white px-2 py-1 text-xs text-neutral-900 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-100"
      >
        {environments.map((environment) => (
          <option key={environment.key} value={environment.key}>
            {environment.name}
          </option>
        ))}
      </select>
    </label>
  );
}

function RunSubmitButton({ ready }: { ready: boolean }) {
  const { pending } = useFormStatus();

  return (
    <Button type="submit" disabled={!ready} loading={pending}>
      {pending ? "Running…" : "Run flow"}
    </Button>
  );
}

function RunHint({
  ready,
  reason,
  stepCount,
}: {
  ready: boolean;
  reason: string | null;
  stepCount: number;
}) {
  const { pending } = useFormStatus();

  if (pending) {
    return (
      <p className="text-xs text-neutral-500 dark:text-neutral-400">
        Running — press Stop to cancel. The report opens when it finishes.
      </p>
    );
  }

  if (!ready && reason) {
    return <p className="text-xs text-warning-700 dark:text-warning-300">{reason}</p>;
  }

  return (
    <p className="text-xs text-neutral-500 dark:text-neutral-400">
      Runs {stepCount} step{stepCount === 1 ? "" : "s"} in order.
    </p>
  );
}

function RunProgressPanel({ flowId }: { flowId: string }) {
  const elapsedMs = useElapsedSinceMount();
  const progress = useFlowProgress(flowId);

  const percent = progress?.percent ?? 0;
  const caption =
    describeFlowStepProgress(progress) ?? describeFlowRunProgress(elapsedMs);

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="flow-run-progress"
      className="w-full max-w-md rounded-xl border border-primary-200 bg-primary-50 p-3 dark:border-primary-900/60 dark:bg-primary-900/20"
    >
      <div className="flex items-center gap-3">
        <Spinner size="sm" />
        <p className="flex-1 text-xs text-primary-900 dark:text-primary-100">
          {caption}
        </p>
        <span
          data-testid="flow-run-percent"
          className="tabular-nums text-xs font-medium text-primary-900 dark:text-primary-100"
        >
          {percent}%
        </span>
        <span className="tabular-nums text-xs text-primary-800/80 dark:text-primary-200/80">
          {formatElapsedClock(elapsedMs)}
        </span>
      </div>

      <div
        role="progressbar"
        aria-label="Flow progress"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        className="mt-2 h-1.5 overflow-hidden rounded-full bg-primary-200/70 dark:bg-primary-900/60"
      >
        <div
          className="h-full rounded-full bg-primary-600 transition-[width] duration-500 ease-out dark:bg-primary-400"
          style={{ width: `${percent}%` }}
        />
      </div>

      <p className="mt-2 text-[11px] text-primary-800/80 dark:text-primary-200/80">
        {progress?.currentStep?.target
          ? `${progress.currentStep.target} · `
          : ""}
        The report opens as soon as the last step finishes, or press Stop to cancel.
      </p>
    </div>
  );
}

function useFlowProgress(flowId: string): E2eFlowRunProgress | null {
  const [progress, setProgress] = useState<E2eFlowRunProgress | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    let inFlight = false;

    const poll = async () => {
      if (inFlight) {
        return;
      }
      inFlight = true;

      try {
        const response = await fetch(
          `/dashboard/flows/${encodeURIComponent(flowId)}/progress`,
          { cache: "no-store", signal: controller.signal },
        );
        if (response.redirected || response.status === 401) {
          window.location.replace("/logout?reason=session_expired");
          return;
        }
        if (response.ok) {
          setProgress((await response.json()) as E2eFlowRunProgress);
        }
      } catch {
      } finally {
        inFlight = false;
      }
    };

    void poll();
    const timer = setInterval(() => void poll(), 1000);

    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, [flowId]);

  return progress;
}

function useElapsedSinceMount(): number {
  const [elapsedMs, setElapsedMs] = useState(0);

  useEffect(() => {
    const startedAt = Date.now();
    const timer = setInterval(() => setElapsedMs(Date.now() - startedAt), 1000);
    return () => clearInterval(timer);
  }, []);

  return elapsedMs;
}
