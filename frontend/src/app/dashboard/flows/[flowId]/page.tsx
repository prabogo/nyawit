import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";

import { fetchEnvironments, fetchRunnerStatus } from "@/lib/backend";
import {
  fetchE2eFlow,
  fetchE2eFlowCatalog,
  fetchE2eFlowRuns,
} from "@/lib/flow-api";
import {
  describeFlowSummary,
  FALLBACK_E2E_FLOW_CATALOG,
  flowRunReadiness,
  formatFlowDuration,
  type E2eFlowCatalogOptions,
} from "@/lib/flows";
import { describeFlowComposition, flowRunRows } from "@/lib/flow-tables";
import { requirePortalSession } from "@/server/session";
import { Button } from "@/components/ui";
import { ManagementPageShell, ManagementSection } from "@/components/suite-page";
import { FlowStatusBadge } from "@/components/flow-badges";
import { StageBadge } from "@/components/stage-badges";
import { FlowSectionTable } from "@/components/flow-tables";
import { RunFlowButton } from "@/components/flow-run-button";
import { EnvTable } from "@/components/env-display";

import { runE2eFlowAction } from "../actions";

export const metadata: Metadata = {
  title: "E2E flow",
};

export const dynamic = "force-dynamic";

export default async function FlowPage({
  params,
  searchParams,
}: {
  params: Promise<{ flowId: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  const session = await requirePortalSession();
  const { flowId } = await params;
  const query = await searchParams;

  const flowResult = await fetchE2eFlow(session.accessToken, flowId);
  if (!flowResult.ok) {
    if (flowResult.status === 404) {
      notFound();
    }
    return (
      <ManagementPageShell
        session={session}
        section="flows"
        title="Flow"
        error={flowResult.error}
      >
        {null}
      </ManagementPageShell>
    );
  }

  const flow = flowResult.data;

  const [runsResult, catalogResult, statusResult, envResult] = await Promise.all([
    fetchE2eFlowRuns(session.accessToken, { flow: flow.id, limit: 100 }),
    fetchE2eFlowCatalog(session.accessToken),
    fetchRunnerStatus(session.accessToken),
    fetchEnvironments(session.accessToken),
  ]);

  const catalog: E2eFlowCatalogOptions = catalogResult.ok
    ? (catalogResult.data as E2eFlowCatalogOptions)
    : FALLBACK_E2E_FLOW_CATALOG;
  const runs = runsResult.ok ? runsResult.data : [];
  const summary = runsResult.ok ? runsResult.summary : null;
  const runner = statusResult.ok ? statusResult.data : null;
  const environments = envResult.ok ? envResult.data.environments : undefined;

  const brokenSteps = flow.steps.filter((step) => step.broken).length;
  const readiness = flowRunReadiness({
    flow,
    brokenSteps,
    runnerConfigured: runner?.runnerConfigured ?? false,
  });

  return (
    <ManagementPageShell
      session={session}
      section="flows"
      trailing={flow.name}
      title={flow.name}
      description={
        <span className="font-mono text-xs">
          {flow.key} · {describeFlowComposition(flow.steps)}
          {summary ? ` · ${describeFlowSummary(summary)}` : ""}
        </span>
      }
      actions={
        <>
          <Button asChild variant="outline">
            <Link href="/dashboard/flows">All flows</Link>
          </Button>
          <Button asChild variant="outline">
            <Link href={`/dashboard/flows/runs?flow=${encodeURIComponent(flow.id)}`}>
              Run history
            </Link>
          </Button>
          <Button asChild>
            <Link href={`/dashboard/flows/${encodeURIComponent(flow.id)}/edit`}>
              Edit flow
            </Link>
          </Button>
        </>
      }
      error={query.error}
    >
      {flow.description ? (
        <p className="mt-4 text-sm text-neutral-600 dark:text-neutral-400">
          {flow.description}
        </p>
      ) : null}

      <div className="mt-6">
        <RunFlowButton
          action={runE2eFlowAction}
          flowId={flow.id}
          ready={readiness.ready}
          reason={readiness.reason}
          stepCount={flow.steps.length}
          liveViewUrl={runner?.liveViewUrl ?? null}
          environments={environments}
        />
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-3">
        <StageBadge stage={flow.stage} />
        <FlowStatusBadge status={flow.lastStatus ?? "errored"} catalog={catalog} />
        <span className="text-xs text-neutral-500 dark:text-neutral-400">
          {flow.lastRunAt
            ? `Last run ${new Date(flow.lastRunAt).toLocaleString()}`
            : "Never run"}
        </span>
      </div>

      <ManagementSection
        title="Steps"
        description="Runs in order; stops at the first failure."
        action={
          <Button asChild variant="outline" size="sm">
            <Link href={`/dashboard/flows/${encodeURIComponent(flow.id)}/edit`}>
              Edit steps
            </Link>
          </Button>
        }
      >
        {flow.steps.length === 0 ? (
          <p className="rounded-lg border border-dashed border-neutral-300 bg-neutral-50 p-4 text-sm text-neutral-600 dark:border-neutral-700 dark:bg-neutral-900/40 dark:text-neutral-400">
            This flow has no steps.
          </p>
        ) : (
          <ol className="space-y-2">
            {flow.steps.map((step) => (
              <li
                key={step.id}
                className="flex flex-wrap items-start justify-between gap-2 rounded-xl border border-neutral-200 bg-white p-3 dark:border-neutral-800 dark:bg-neutral-900"
              >
                <div className="min-w-0">
                  <p className="flex items-center gap-2 text-sm text-neutral-900 dark:text-neutral-100">
                    <span className="tabular-nums text-neutral-400 dark:text-neutral-500">
                      {step.ordinal + 1}.
                    </span>
                    <span className="font-medium">{step.label}</span>
                  </p>
                  <p className="mt-1 font-mono text-xs text-neutral-500 dark:text-neutral-400">
                    Spec
                    {step.target ? ` · ${step.target}` : ""}
                    {step.ordinal > 0 && step.delaySeconds > 0
                      ? ` · waits ${formatFlowDuration(step.delaySeconds * 1000)}`
                      : ""}
                  </p>
                  {step.broken ? (
                    <p className="mt-1 text-xs text-warning-700 dark:text-warning-300">
                      Its spec was deleted.
                    </p>
                  ) : null}
                </div>

                {step.specId ? (
                  <Link
                    href={`/dashboard/specs/${encodeURIComponent(step.specId)}`}
                    className="text-xs text-primary-600 hover:underline dark:text-primary-400"
                  >
                    Open spec →
                  </Link>
                ) : null}
                </li>
            ))}
          </ol>
        )}
      </ManagementSection>

      <ManagementSection
        title="Flow env"
        description="Wins over every step's spec env and suite env."
      >
        {Object.keys(flow.env).length === 0 ? (
          <p className="text-sm text-neutral-600 dark:text-neutral-400">
            No flow env yet.
          </p>
        ) : (
          <EnvTable env={flow.env} />
        )}
      </ManagementSection>

      <ManagementSection
        title="Flow runs"
        description={
          summary ? `${describeFlowSummary(summary)} — the newest first.` : "Nothing has run yet."
        }
        action={
          <Button asChild variant="outline" size="sm">
            <Link href={`/dashboard/flows/runs?flow=${encodeURIComponent(flow.id)}`}>
              All flow runs
            </Link>
          </Button>
        }
      >
        {!runsResult.ok ? (
          <p className="text-sm text-warning-700 dark:text-warning-300">
            {runsResult.error}
          </p>
        ) : (
          <FlowSectionTable
            runRows={flowRunRows(runs)}
            statusOptions={catalog.statuses}
            emptyMessage="This flow has never run."
          />
        )}
      </ManagementSection>

    </ManagementPageShell>
  );
}
