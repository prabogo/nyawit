import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";

import {
  fetchCatalog,
  fetchSuite,
  fetchRunnerStatus,
  fetchRuns,
  type Catalog,
} from "@/lib/backend";
import {
  describeRunSummary,
  FALLBACK_CATALOG,
  missingEnvKeys,
  type CatalogOptions,
} from "@/lib/suite";
import { runRows, specRows } from "@/lib/suite-tables";
import { requirePortalSession } from "@/server/session";
import { Button } from "@/components/ui";
import { SubmitButton } from "@/components/submit-button";
import { PortalPageShell, SuiteSection } from "@/components/suite-page";
import { Notice } from "@/components/management";
import { SuiteSectionTable } from "@/components/suite-section-table";
import { EnvTable, envKeySummary } from "@/components/env-display";

import { deleteSuiteAction } from "../../actions";

export const metadata: Metadata = {
  title: "Suite",
};

export const dynamic = "force-dynamic";

export default async function SuitePage({
  params,
  searchParams,
}: {
  params: Promise<{ suiteId: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  const session = await requirePortalSession();
  const { suiteId } = await params;
  const query = await searchParams;

  const suiteResult = await fetchSuite(session.accessToken, suiteId);
  if (!suiteResult.ok) {
    if (suiteResult.status === 404) {
      notFound();
    }
    return (
      <PortalPageShell
        session={session}
        section="suites"
        title="Suite"
        error={suiteResult.error}
      >
        {null}
      </PortalPageShell>
    );
  }

  const { suite, specs } = suiteResult.data;

  const [runsResult, catalogResult, statusResult] = await Promise.all([
    fetchRuns(session.accessToken, { suite: suite.id, limit: 100 }),
    fetchCatalog(session.accessToken),
    fetchRunnerStatus(session.accessToken),
  ]);

  const catalog: CatalogOptions = catalogResult.ok
    ? (catalogResult.data as Catalog)
    : FALLBACK_CATALOG;
  const runs = runsResult.ok ? runsResult.data : [];
  const summary = runsResult.ok ? runsResult.summary : null;

  const runnerConfigured = statusResult.ok ? statusResult.data.runnerConfigured : false;
  const blankKeys = missingEnvKeys(suite);

  const specTableRows = specRows(specs, [suite]);
  const runTableRows = runRows(runs);
  const environmentBaseUrls = Object.entries(suite.baseUrlByEnvironment ?? {});
  const baseUrlLabel =
    suite.baseUrl ?? (environmentBaseUrls.length > 0 ? "Per environment" : "not set");

  return (
    <PortalPageShell
      session={session}
      section="suites"
      trailing={suite.name}
      title={suite.name}
      description={
        <span className="font-mono text-xs">
          {suite.key} · {specs.length} spec{specs.length === 1 ? "" : "s"}
          {summary ? ` · ${describeRunSummary(summary)}` : ""}
        </span>
      }
      actions={
        <Button asChild>
          <Link
            href={`/dashboard/suites/${encodeURIComponent(suite.id)}/edit`}
          >
            Edit suite
          </Link>
        </Button>
      }
      error={query.error}
    >
      {suite.description ? (
        <p className="mt-4 text-sm text-neutral-600 dark:text-neutral-400">
          {suite.description}
        </p>
      ) : null}

      {blankKeys.length > 0 || !runnerConfigured ? (
        <div className="mt-6 rounded-2xl border border-warning-200 bg-warning-50 p-4 text-sm text-warning-700 dark:border-warning-900/60 dark:bg-warning-900/20 dark:text-warning-300">
          <p className="font-medium text-warning-800 dark:text-warning-200">
            Before the first run
          </p>
          <ul className="mt-2 list-inside list-disc space-y-1">
            {!runnerConfigured ? <li>No runner configured.</li> : null}
            {blankKeys.length > 0 ? (
              <li>
                Blank env: <code>{blankKeys.join(", ")}</code>{" "}
                <Link
                  href={`/dashboard/suites/${encodeURIComponent(suite.id)}/edit`}
                  className="underline"
                >
                  Fill them in
                </Link>
                .
              </li>
            ) : null}
          </ul>
        </div>
      ) : (
        <Notice tone="success" className="mt-6 rounded-2xl p-4">
          Ready to run.
        </Notice>
      )}

      <SuiteSection
        title="Specs"
        description={`${specs.length} spec${specs.length === 1 ? "" : "s"} in this suite.`}
        action={
          <div className="flex flex-wrap gap-2">
            <Button asChild variant="outline" size="sm">
              <Link
                href={`/dashboard/specs/record?suite=${encodeURIComponent(suite.id)}`}
              >
                Record in browser
              </Link>
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link
                href={`/dashboard/specs/builder?suite=${encodeURIComponent(suite.id)}`}
              >
                Record scenario
              </Link>
            </Button>
          </div>
        }
      >
        <SuiteSectionTable
          kind="specs"
          specRows={specTableRows}
          statusOptions={catalog.statuses}
          emptyMessage="No spec yet."
        />
      </SuiteSection>

      <SuiteSection
        title="Integration runs"
        description={
          summary
            ? `${describeRunSummary(summary)} — the newest first.`
            : "Nothing has run in this suite yet."
        }
        action={
          <Button asChild variant="outline" size="sm">
            <Link
              href={`/dashboard/runs?suite=${encodeURIComponent(suite.id)}`}
            >
              All integration runs
            </Link>
          </Button>
        }
      >
        {!runsResult.ok ? (
          <p className="text-sm text-warning-700 dark:text-warning-300">
            {runsResult.error}
          </p>
        ) : (
          <SuiteSectionTable
            kind="runs"
            runRows={runTableRows}
            statusOptions={catalog.statuses}
            emptyMessage="Nothing has run in this suite yet."
          />
        )}
      </SuiteSection>

      <SuiteSection title="Configuration">
        <dl className="grid gap-4 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-xs uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
              Base URL
            </dt>
            <dd className="mt-1 font-mono text-xs text-neutral-800 dark:text-neutral-200">
              {baseUrlLabel}
              {environmentBaseUrls.length > 0 ? (
                <ul className="mt-1 space-y-0.5 text-neutral-500 dark:text-neutral-400">
                  {environmentBaseUrls.map(([environment, url]) => (
                    <li key={environment}>
                      {environment}: {url}
                    </li>
                  ))}
                </ul>
              ) : null}
            </dd>
          </div>
          <div>
            <dt className="text-xs uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
              Browser
            </dt>
            <dd className="mt-1 font-mono text-xs text-neutral-800 dark:text-neutral-200">
              {suite.browser ?? "runner default"}
            </dd>
          </div>
          <div>
            <dt className="text-xs uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
              Spec pattern
            </dt>
            <dd className="mt-1 font-mono text-xs text-neutral-800 dark:text-neutral-200">
              {suite.specPattern}
            </dd>
          </div>
          <div>
            <dt className="text-xs uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
              Created
            </dt>
            <dd className="mt-1 text-xs text-neutral-800 dark:text-neutral-200">
              {suite.createdAt ? new Date(suite.createdAt).toLocaleString() : "—"}
            </dd>
          </div>
        </dl>

        {Object.keys(suite.env).length > 0 ? (
          <details className="mt-4">
            <summary className="cursor-pointer text-xs text-neutral-500 hover:underline dark:text-neutral-400">
              Suite env ({Object.keys(suite.env).length} keys:{" "}
              {envKeySummary(suite.env)})
            </summary>
            <div className="mt-2">
              <EnvTable env={suite.env} />
            </div>
          </details>
        ) : null}
      </SuiteSection>

      <SuiteSection
        tone="danger"
        title="Delete suite"
        description={
          <>
            Deleting the suite removes its {specs.length} spec
            {specs.length === 1 ? "" : "s"} and their version history. Past runs stay
            readable, because each run keeps its own spec snapshot.
          </>
        }
      >
        <form action={deleteSuiteAction}>
          <input type="hidden" name="suiteId" value={suite.id} />
          <SubmitButton variant="outline" pendingLabel="Deleting…">
            Delete suite
          </SubmitButton>
        </form>
      </SuiteSection>

    </PortalPageShell>
  );
}
