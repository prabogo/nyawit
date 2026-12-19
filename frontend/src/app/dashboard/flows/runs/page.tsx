import Link from "next/link";
import type { Metadata } from "next";

import { fetchRunnerStatus } from "@/lib/backend";
import {
  fetchE2eFlow,
  fetchE2eFlowCatalog,
  fetchE2eFlowRuns,
} from "@/lib/flow-api";
import {
  describeFlowSummary,
  FALLBACK_E2E_FLOW_CATALOG,
  type E2eFlowCatalogOptions,
} from "@/lib/flows";
import { flowRunRows } from "@/lib/flow-tables";
import { requirePortalSession } from "@/server/session";
import { Button } from "@/components/ui";
import { ManagementPageShell } from "@/components/suite-page";
import { Notice } from "@/components/management";
import { FlowRunsTable } from "@/components/flow-tables";

export const metadata: Metadata = {
  title: "E2E flow runs",
};

export const dynamic = "force-dynamic";

export default async function FlowRunsPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; flow?: string }>;
}) {
  const session = await requirePortalSession();
  const params = await searchParams;

  const [runsResult, catalogResult, statusResult, flowResult] = await Promise.all([
    fetchE2eFlowRuns(session.accessToken, { flow: params.flow, limit: 500 }),
    fetchE2eFlowCatalog(session.accessToken),
    fetchRunnerStatus(session.accessToken),
    params.flow ? fetchE2eFlow(session.accessToken, params.flow) : null,
  ]);

  const catalog: E2eFlowCatalogOptions = catalogResult.ok
    ? (catalogResult.data as E2eFlowCatalogOptions)
    : FALLBACK_E2E_FLOW_CATALOG;
  const runs = runsResult.ok ? runsResult.data : [];
  const summary = runsResult.ok ? runsResult.summary : null;
  const runner = statusResult.ok ? statusResult.data : null;
  const scopedFlow = flowResult?.ok ? flowResult.data : null;

  return (
    <ManagementPageShell
      session={session}
      section="flow-runs"
      title="Flow runs"
      description={
        summary ? describeFlowSummary(summary) : "Run history unavailable"
      }
      actions={
        <>
          <Button asChild variant="outline">
            <Link href="/dashboard/flows">Flows</Link>
          </Button>
          <Button asChild variant="outline">
            <Link href="/dashboard/flows/new">New flow</Link>
          </Button>
        </>
      }
      error={params.error}
    >
      {runner && !runner.runnerConfigured ? (
        <Notice className="mt-4 text-xs">
          No runner configured — steps are recorded as{" "}
          <em>Not executable</em>.
        </Notice>
      ) : null}

      {scopedFlow || params.flow ? (
        <p className="mt-4 text-xs text-neutral-500 dark:text-neutral-400">
          Scoped to{" "}
          <strong className="text-neutral-700 dark:text-neutral-300">
            {scopedFlow?.name ?? params.flow}
          </strong>{" "}
          ·{" "}
          <Link
            href="/dashboard/flows/runs"
            className="text-primary-600 hover:underline dark:text-primary-400"
          >
            Show all
          </Link>
        </p>
      ) : null}

      {!runsResult.ok ? (
        <Notice className="mt-8 p-6">{runsResult.error}</Notice>
      ) : (
        <div className="mt-6">
          <FlowRunsTable
            key={params.flow ?? "all"}
            rows={flowRunRows(runs)}
            statusOptions={catalog.statuses}
            defaultFlowLabel={
              scopedFlow
                ? `${scopedFlow.key}/${scopedFlow.name}`
                : undefined
            }
          />
        </div>
      )}
    </ManagementPageShell>
  );
}
