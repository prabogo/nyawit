import Link from "next/link";
import type { Metadata } from "next";

import {
  fetchCatalog,
  fetchSuites,
  fetchSpecs,
  type Catalog,
} from "@/lib/backend";
import {
  FALLBACK_CATALOG,
  type CatalogOptions,
} from "@/lib/suite";
import { specRows } from "@/lib/suite-tables";
import { requirePortalSession } from "@/server/session";
import { Button } from "@/components/ui";
import { PortalPageShell } from "@/components/suite-page";
import { Notice } from "@/components/management";
import { SpecsTable } from "@/components/suite-tables";

export const metadata: Metadata = {
  title: "Specs",
};

export const dynamic = "force-dynamic";

export default async function SpecsPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; suite?: string }>;
}) {
  const session = await requirePortalSession();
  const params = await searchParams;

  const [specsResult, suitesResult, catalogResult] = await Promise.all([
    fetchSpecs(session.accessToken),
    fetchSuites(session.accessToken),
    fetchCatalog(session.accessToken),
  ]);

  const catalog: CatalogOptions = catalogResult.ok
    ? (catalogResult.data as Catalog)
    : FALLBACK_CATALOG;
  const specs = specsResult.ok ? specsResult.data : [];
  const suites = suitesResult.ok ? suitesResult.data : [];

  const rows = specRows(specs, suites);
  const preselected = params.suite
    ? suites.find((suite) => suite.id === params.suite)
    : null;
  const preselectedKey = preselected?.key ?? null;

  return (
    <PortalPageShell
      session={session}
      section="specs"
      title="Specs"
      description={
        specsResult.ok
          ? `${specs.length} spec${specs.length === 1 ? "" : "s"} across ${suites.length} suite${
              suites.length === 1 ? "" : "s"
            }`
          : "Specs unavailable"
      }
      actions={
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline">
            <Link
              href={
                preselected
                  ? `/dashboard/specs/record?suite=${encodeURIComponent(preselected.id)}`
                  : "/dashboard/specs/record"
              }
            >
              Record in browser
            </Link>
          </Button>
          <Button asChild>
            <Link
              href={
                preselected
                  ? `/dashboard/specs/builder?suite=${encodeURIComponent(preselected.id)}`
                  : "/dashboard/specs/builder"
              }
            >
              Record scenario
            </Link>
          </Button>
        </div>
      }
      error={params.error}
    >
      {preselected ? (
        <p className="mt-4 text-xs text-neutral-500 dark:text-neutral-400">
          Scoped to{" "}
          <strong className="text-neutral-700 dark:text-neutral-300">
            {preselected.name}
          </strong>{" "}
          ·{" "}
          <Link
            href="/dashboard/specs"
            className="text-primary-600 hover:underline dark:text-primary-400"
          >
            Show all
          </Link>
        </p>
      ) : null}

      {!specsResult.ok ? (
        <Notice className="mt-8 p-6">{specsResult.error}</Notice>
      ) : suites.length === 0 ? (
        <p className="mt-8 rounded-2xl border border-dashed border-neutral-300 bg-neutral-50 p-6 text-center text-sm text-neutral-600 dark:border-neutral-700 dark:bg-neutral-900/40 dark:text-neutral-400">
          Create a suite first.{" "}
          <Link
            href="/dashboard/suites/new"
            className="text-primary-600 hover:underline dark:text-primary-400"
          >
            New suite
          </Link>
        </p>
      ) : (
        <div className="mt-6">
          <SpecsTable
            key={preselected?.id ?? "all"}
            rows={rows}
            statusOptions={catalog.statuses}
            defaultSuiteKey={preselectedKey ?? undefined}
          />
        </div>
      )}
    </PortalPageShell>
  );
}
