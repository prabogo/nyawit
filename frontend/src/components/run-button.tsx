"use client";

import { useEffect, useState } from "react";
import { useFormStatus } from "react-dom";

import { describeRunProgress, formatElapsedClock } from "@/lib/suite";
import {
  DEFAULT_ENVIRONMENTS,
  defaultEnvironmentKey,
  type Environment,
} from "@/lib/environment";
import { LiveBrowserPanel } from "./live-browser-panel";
import { StopRunButton } from "./stop-run-button";
import { Button, Spinner } from "./ui";

export function RunSpecButton({
  action,
  specId,
  ready,
  reason,
  liveViewUrl = null,
  environments: environmentList,
}: {
  action: (formData: FormData) => Promise<void>;
  specId: string;
  ready: boolean;
  reason: string | null;
  liveViewUrl?: string | null;
  environments?: readonly Environment[];
}) {
  const environments = environmentList ?? DEFAULT_ENVIRONMENTS;
  return (
    <form action={action} className="w-full">
      <input type="hidden" name="specId" value={specId} />
      <RunBody
        specId={specId}
        ready={ready}
        reason={reason}
        liveViewUrl={liveViewUrl}
        environments={environments}
      />
    </form>
  );
}

function RunBody({
  specId,
  ready,
  reason,
  liveViewUrl,
  environments,
}: {
  specId: string;
  ready: boolean;
  reason: string | null;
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
              endpoint={`/dashboard/specs/${encodeURIComponent(specId)}/stop`}
            />
          ) : null}
          <RunHint ready={ready} reason={reason} />
        </div>
        {pending ? <RunProgressPanel /> : null}
      </div>

      <LiveBrowserPanel url={liveViewUrl} />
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
      {pending ? "Running…" : "Run spec"}
    </Button>
  );
}

function RunHint({ ready, reason }: { ready: boolean; reason: string | null }) {
  const { pending } = useFormStatus();

  if (pending) {
    return (
      <p className="text-xs text-neutral-500 dark:text-neutral-400">
        Running — press Stop to cancel. The report opens when it finishes.
      </p>
    );
  }

  if (!ready && reason) {
    return (
      <p className="text-xs text-warning-700 dark:text-warning-300">{reason}</p>
    );
  }

  return (
    <p className="text-xs text-neutral-500 dark:text-neutral-400">
      Runs the spec in the runner.
    </p>
  );
}

function RunProgressPanel() {
  const elapsedMs = useElapsedSinceMount();

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="run-progress"
      className="w-full max-w-md rounded-xl border border-primary-200 bg-primary-50 p-3 dark:border-primary-900/60 dark:bg-primary-900/20"
    >
      <div className="flex items-center gap-3">
        <Spinner size="sm" />
        <p className="flex-1 text-xs text-primary-900 dark:text-primary-100">
          {describeRunProgress(elapsedMs)}
        </p>
        <span className="tabular-nums text-xs font-medium text-primary-900 dark:text-primary-100">
          {formatElapsedClock(elapsedMs)}
        </span>
      </div>

      <div className="mt-2 h-1 overflow-hidden rounded-full bg-primary-200/70 dark:bg-primary-900/60">
        <div className="h-full w-1/3 rounded-full bg-primary-600 motion-safe:animate-[run-progress_1.6s_ease-in-out_infinite] motion-reduce:w-full dark:bg-primary-400" />
      </div>

      <p className="mt-2 text-[11px] text-primary-800/80 dark:text-primary-200/80">
        Keep this tab open to reach the report, or press Stop to cancel.
      </p>
    </div>
  );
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
