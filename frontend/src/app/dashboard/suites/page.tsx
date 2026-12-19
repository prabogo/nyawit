import Link from "next/link";
import type { Metadata } from "next";

import {
  fetchCatalog,
  fetchSuites,
  fetchRunnerStatus,
  fetchSpecs,
  type Catalog,
} from "@/lib/backend";
import {
  FALLBACK_CATALOG,
  type CatalogOptions,
} from "@/lib/suite";
import { suiteRows } from "@/lib/suite-tables";
import { requirePortalSession } from "@/server/session";
import { Button } from "@/components/ui";
import { PortalPageShell } from "@/components/suite-page";
import { Notice } from "@/components/management";
import { SuitesTable } from "@/components/suite-tables";

export const metadata: Metadata = {
  title: "Suites",
};

export const dynamic = "force-dynamic";

export default async function SuitesPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const session = await requirePortalSession();
  const params = await searchParams;

  const [suitesResult, catalogResult, statusResult, specsResult] = await Promise.all([
    fetchSuites(session.accessToken),
    fetchCatalog(session.accessToken),
    fetchRunnerStatus(session.accessToken),
    fetchSpecs(session.accessToken),
  ]);

  const catalog: CatalogOptions = catalogResult.ok
    ? (catalogResult.data as Catalog)
    : FALLBACK_CATALOG;
  const suites = suitesResult.ok ? suitesResult.data : [];
  const specs = specsResult.ok ? specsResult.data : [];
  const runner = statusResult.ok ? statusResult.data : null;

  const rows = suiteRows(suites);

  return (
    <PortalPageShell
      session={session}
      section="suites"
      title="Suites"
      description={
        suitesResult.ok
          ? `${suites.length} suite${suites.length === 1 ? "" : "s"} · ${specs.length} spec${
              specs.length === 1 ? "" : "s"
            }`
          : "Suites unavailable"
      }
      actions={
        <Button asChild>
          <Link href="/dashboard/suites/new">New suite</Link>
        </Button>
      }
      error={params.error}
    >
      {runner && !runner.runnerConfigured ? (
        <Notice className="mt-4 text-xs">
          No runner configured — runs are recorded as <em>No runner</em>.
        </Notice>
      ) : null}

      {!suitesResult.ok ? (
        <Notice className="mt-8 p-6">{suitesResult.error}</Notice>
      ) : (
        <div className="mt-6">
          <SuitesTable rows={rows} browserOptions={catalog.browsers} />
        </div>
      )}
    </PortalPageShell>
  );
}
