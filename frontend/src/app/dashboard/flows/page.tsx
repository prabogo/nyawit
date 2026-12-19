import Link from "next/link";
import type { Metadata } from "next";

import {
  fetchE2eFlowCatalog,
  fetchE2eFlows,
  fetchE2eFlowRuns,
} from "@/lib/flow-api";
import { fetchRunnerStatus } from "@/lib/backend";
import {
  describeFlowSummary,
  FALLBACK_E2E_FLOW_CATALOG,
  type E2eFlowCatalogOptions,
} from "@/lib/flows";
import { flowRows } from "@/lib/flow-tables";
import { requirePortalSession } from "@/server/session";
import { Button } from "@/components/ui";
import { ManagementPageShell } from "@/components/suite-page";
import { Notice } from "@/components/management";
import { FlowsTable } from "@/components/flow-tables";

export const metadata: Metadata = {
  title: "E2E flows",
};

export const dynamic = "force-dynamic";

export default async function FlowsOverviewPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const session = await requirePortalSession();
  const params = await searchParams;

  const [flowsResult, runsResult, catalogResult, statusResult] = await Promise.all([
    fetchE2eFlows(session.accessToken),
    fetchE2eFlowRuns(session.accessToken, { limit: 100 }),
    fetchE2eFlowCatalog(session.accessToken),
    fetchRunnerStatus(session.accessToken),
  ]);

  const catalog: E2eFlowCatalogOptions = catalogResult.ok
    ? (catalogResult.data as E2eFlowCatalogOptions)
    : FALLBACK_E2E_FLOW_CATALOG;
  const flows = flowsResult.ok ? flowsResult.data : [];
  const summary = runsResult.ok ? runsResult.summary : null;
  const runner = statusResult.ok ? statusResult.data : null;

  const rows = flowRows(flows);

  return (
    <ManagementPageShell
      session={session}
      section="flows"
      title="E2E flows"
      description={
        summary
          ? `${describeFlowSummary(summary)} · ${flows.length} flow${
              flows.length === 1 ? "" : "s"
            }`
          : "Flows unavailable"
      }
      actions={
        <>
          <Button asChild variant="outline">
            <Link href="/dashboard/flows/runs">Run history</Link>
          </Button>
          <Button asChild>
            <Link href="/dashboard/flows/new">New flow</Link>
          </Button>
        </>
      }
      error={params.error}
    >
      {runner && !runner.runnerConfigured ? (
        <Notice className="mt-6 text-xs">
          No runner configured — steps are recorded as{" "}
          <em>Not executable</em>. Set <code>RUNNER_URL</code>.
        </Notice>
      ) : null}

      {!flowsResult.ok ? (
        <Notice className="mt-8 p-6">{flowsResult.error}</Notice>
      ) : (
        <div className="mt-6">
          <FlowsTable rows={rows} statusOptions={catalog.statuses} />
        </div>
      )}
    </ManagementPageShell>
  );
}
