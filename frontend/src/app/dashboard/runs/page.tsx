import Link from "next/link";
import type { Metadata } from "next";

import {
  fetchCatalog,
  fetchSuites,
  fetchRunnerStatus,
  fetchRuns,
  fetchSpec,
  type Catalog,
} from "@/lib/backend";
import {
  describeRunSummary,
  FALLBACK_CATALOG,
  type CatalogOptions,
} from "@/lib/suite";
import { runRows } from "@/lib/suite-tables";
import { requirePortalSession } from "@/server/session";
import { Button } from "@/components/ui";
import { PortalPageShell } from "@/components/suite-page";
import { Notice } from "@/components/management";
import { RunsTable } from "@/components/suite-tables";

export const metadata: Metadata = {
  title: "Integration runs",
};

export const dynamic = "force-dynamic";

export default async function RunsPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; spec?: string; suite?: string }>;
}) {
  const session = await requirePortalSession();
  const params = await searchParams;

  const [runsResult, catalogResult, suitesResult, statusResult, specResult] =
    await Promise.all([
      fetchRuns(session.accessToken, {
        spec: params.spec,
        suite: params.suite,
        limit: 500,
      }),
      fetchCatalog(session.accessToken),
      fetchSuites(session.accessToken),
      fetchRunnerStatus(session.accessToken),
      params.spec ? fetchSpec(session.accessToken, params.spec) : null,
    ]);

  const catalog: CatalogOptions = catalogResult.ok
    ? (catalogResult.data as Catalog)
    : FALLBACK_CATALOG;
  const runs = runsResult.ok ? runsResult.data : [];
  const summary = runsResult.ok ? runsResult.summary : null;
  const suites = suitesResult.ok ? suitesResult.data : [];
  const runner = statusResult.ok ? statusResult.data : null;

  const rows = runRows(runs);
  const scopedSuite = params.suite
    ? (suites.find(
        (suite) => suite.id === params.suite || suite.key === params.suite,
      ) ?? null)
    : null;
  const scopedSpec = specResult?.ok ? specResult.data : null;

  return (
    <PortalPageShell
      session={session}
      section="runs"
      title="Integration runs"
      description={
        summary ? describeRunSummary(summary) : "Run history unavailable"
      }
      actions={
        <>
          <Button asChild variant="outline">
            <Link href="/dashboard/suites">Suites</Link>
          </Button>
          <Button asChild variant="outline">
            <Link href="/dashboard/specs">Specs</Link>
          </Button>
        </>
      }
      error={params.error}
    >
      {runner && !runner.runnerConfigured ? (
        <Notice className="mt-4 text-xs">
          No runner configured — runs are recorded as <em>No runner</em>.
        </Notice>
      ) : null}

      {scopedSuite || scopedSpec ? (
        <p className="mt-4 text-xs text-neutral-500 dark:text-neutral-400">
          Scoped to{" "}
          <strong className="text-neutral-700 dark:text-neutral-300">
            {scopedSuite ? scopedSuite.name : (scopedSpec?.name ?? params.spec)}
          </strong>{" "}
          ·{" "}
          <Link
            href="/dashboard/runs"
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
          <RunsTable
            key={`${params.suite ?? ""}|${params.spec ?? ""}`}
            rows={rows}
            statusOptions={catalog.statuses}
            defaultSpecLabel={
              scopedSpec ? `${scopedSpec.suiteKey}/${scopedSpec.name}` : undefined
            }
          />
        </div>
      )}
    </PortalPageShell>
  );
}
