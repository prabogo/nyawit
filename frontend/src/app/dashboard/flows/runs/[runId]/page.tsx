import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";

import { fetchRun, type Run } from "@/lib/backend";
import { fetchE2eFlowCatalog, fetchE2eFlowRun } from "@/lib/flow-api";
import {
  describeStepProgress,
  FALLBACK_E2E_FLOW_CATALOG,
  type E2eFlowCatalogOptions,
} from "@/lib/flows";
import { requirePortalSession } from "@/server/session";
import { Button, Card as UiCard, CardBody } from "@/components/ui";
import { SubmitButton } from "@/components/submit-button";
import { ManagementPageShell } from "@/components/suite-page";
import { FlowStatusBadge } from "@/components/flow-badges";
import { ExpectationBadge, StageBadge } from "@/components/stage-badges";
import { EnvironmentBadge } from "@/components/environment-badge";
import { FlowRunReport } from "@/components/flow-report";

import { deleteE2eFlowRunAction } from "../../actions";

export const metadata: Metadata = {
  title: "E2E flow run",
};

export const dynamic = "force-dynamic";

export default async function FlowRunPage({
  params,
}: {
  params: Promise<{ runId: string }>;
}) {
  const session = await requirePortalSession();
  const { runId } = await params;

  const [runResult, catalogResult] = await Promise.all([
    fetchE2eFlowRun(session.accessToken, runId),
    fetchE2eFlowCatalog(session.accessToken),
  ]);

  if (!runResult.ok) {
    if (runResult.status === 404) {
      notFound();
    }
    return (
      <ManagementPageShell
        session={session}
        section="flow-runs"
        title="Flow run"
        error={runResult.error}
      >
        {null}
      </ManagementPageShell>
    );
  }

  const run = runResult.data;
  const catalog: E2eFlowCatalogOptions = catalogResult.ok
    ? (catalogResult.data as E2eFlowCatalogOptions)
    : FALLBACK_E2E_FLOW_CATALOG;

  const stepRunIds = [
    ...new Set(
      run.steps
        .map((step) => step.suiteRunId)
        .filter((id): id is string => Boolean(id)),
    ),
  ];
  const stepRuns: Record<string, Run | null> = {};
  await Promise.all(
    stepRunIds.map(async (id) => {
      const result = await fetchRun(session.accessToken, id);
      stepRuns[id] = result.ok ? result.data : null;
    }),
  );

  return (
    <ManagementPageShell
      session={session}
      section="flow-runs"
      trailing={run.flowName ?? "Deleted flow"}
      title={run.flowName ?? "Deleted flow"}
      description={
        <>
          <span className="block truncate font-mono text-xs">
            {run.flowKey ? `${run.flowKey} · ` : ""}
            {describeStepProgress(run)}
          </span>
          <span className="mt-1 block text-xs">
            {run.createdAt ? new Date(run.createdAt).toLocaleString() : "unknown time"}
            {run.triggeredBy ? ` · ${run.triggeredBy}` : ""}
          </span>
        </>
      }
      actions={
        <>
          {run.flowId ? (
            <Button asChild variant="outline">
              <Link href={`/dashboard/flows/${encodeURIComponent(run.flowId)}`}>
                Back to flow
              </Link>
            </Button>
          ) : null}
          <Button asChild variant="outline">
            <Link href="/dashboard/flows/runs">All flow runs</Link>
          </Button>
        </>
      }
    >
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <FlowStatusBadge status={run.status} catalog={catalog} />
        <StageBadge stage={run.stage} />
        <EnvironmentBadge environment={run.environment} />
        <ExpectationBadge
          expectation={run.expectation}
          stage={run.stage}
          status={run.status}
        />
      </div>

      <FlowRunReport run={run} catalog={catalog} stepRuns={stepRuns} />

      <UiCard variant="filled" className="mt-8">
        <CardBody className="pt-6">
          <div className="flex flex-wrap items-center gap-4">
            <form action={deleteE2eFlowRunAction}>
              <input type="hidden" name="runId" value={run.id} />
              {run.flowId ? (
                <input type="hidden" name="flowId" value={run.flowId} />
              ) : null}
              <SubmitButton variant="outline" pendingLabel="Deleting…">
                Delete run
              </SubmitButton>
            </form>

            <p className="text-xs text-neutral-500 dark:text-neutral-400">
              Run id{" "}
              <code className="rounded bg-neutral-200 px-1 py-0.5 dark:bg-neutral-800">
                {run.id}
              </code>
            </p>
          </div>
        </CardBody>
      </UiCard>
    </ManagementPageShell>
  );
}
