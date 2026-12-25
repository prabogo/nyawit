import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";

import {
  fetchCatalog,
  fetchEnvironments,
  fetchSuite,
  fetchRunnerStatus,
  fetchRuns,
  fetchSpec,
  type Catalog,
} from "@/lib/backend";
import {
  describeRunSummary,
  FALLBACK_CATALOG,
  runReadiness,
  type CatalogOptions,
} from "@/lib/suite";
import { runRows } from "@/lib/suite-tables";
import {
  buildFlakeHistory,
  computeFlakeSummary,
  DEFAULT_FLAKE_WINDOW,
  flakeStreak,
  flakeTone,
  formatFlakeScore,
  summariseFlakeFailures,
} from "@/lib/dashboard";
import {
  fetchTestCycleStatus,
  type TestCycleStatusView,
} from "@/lib/test-cycle-api";
import { fetchContracts } from "@/lib/contracts-api";
import {
  CONTRACT_KIND_LABELS,
  CONTRACT_STATUS_LABELS,
  contractsForSpec,
  contractStatusTone,
} from "@/lib/contracts";
import { requirePortalSession } from "@/server/session";
import { Badge, Button, type BadgeVariant } from "@/components/ui";
import { SubmitButton } from "@/components/submit-button";
import { PortalPageShell, SuiteSection } from "@/components/suite-page";
import { RunSpecButton } from "@/components/run-button";
import { RunStatusBadge } from "@/components/suite-badges";
import { StageBadge, TestCycleStatusBadge } from "@/components/stage-badges";
import { SuiteSectionTable } from "@/components/suite-section-table";
import { EnvTable } from "@/components/env-display";
import { FlakeDonut } from "@/components/dashboard-charts";

import {
  deleteSpecAction,
  runSpecAction,
  setSpecQuarantineAction,
  startTestCycleAction,
} from "../../actions";

export const metadata: Metadata = {
  title: "Spec",
};

export const dynamic = "force-dynamic";

export default async function SpecPage({
  params,
  searchParams,
}: {
  params: Promise<{ specId: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  const session = await requirePortalSession();
  const { specId } = await params;
  const query = await searchParams;

  const specResult = await fetchSpec(session.accessToken, specId);
  if (!specResult.ok) {
    if (specResult.status === 404) {
      notFound();
    }
    return (
      <PortalPageShell
        session={session}
        section="specs"
        title="Spec"
        error={specResult.error}
      >
        {null}
      </PortalPageShell>
    );
  }

  const spec = specResult.data;

  const [
    catalogResult,
    statusResult,
    suiteResult,
    runsResult,
    envResult,
    cycleResult,
    contractsResult,
  ] = await Promise.all([
    fetchCatalog(session.accessToken),
    fetchRunnerStatus(session.accessToken),
    fetchSuite(session.accessToken, spec.suiteId),
    fetchRuns(session.accessToken, { spec: spec.id, limit: 100 }),
    fetchEnvironments(session.accessToken),
    fetchTestCycleStatus(session.accessToken, spec.id),
    fetchContracts(session.accessToken, { limit: 500 }),
  ]);

  const catalog: CatalogOptions = catalogResult.ok
    ? (catalogResult.data as Catalog)
    : FALLBACK_CATALOG;
  const runnerConfigured = statusResult.ok ? statusResult.data.runnerConfigured : false;
  const liveViewUrl = statusResult.ok ? statusResult.data.liveViewUrl ?? null : null;
  const suite = suiteResult.ok ? suiteResult.data.suite : null;
  const runs = runsResult.ok ? runsResult.data : [];
  const summary = runsResult.ok ? runsResult.summary : null;
  const environments = envResult.ok ? envResult.data.environments : undefined;
  const testCycle: TestCycleStatusView | null = cycleResult.ok
    ? cycleResult.data
    : null;
  const activeCycle = testCycle?.current ?? testCycle?.latest ?? null;
  const specContracts = contractsResult.ok
    ? contractsForSpec(contractsResult.data, spec)
    : [];

  const readiness = runReadiness({ runnerConfigured, suite });
  const editHref = `/dashboard/specs/${encodeURIComponent(spec.id)}/edit`;
  const suiteHref = `/dashboard/suites/${encodeURIComponent(spec.suiteId)}`;

  const flakeWindow = spec.flakeWindow ?? DEFAULT_FLAKE_WINDOW;
  const flake = computeFlakeSummary(runs, { window: flakeWindow });
  const history = buildFlakeHistory(runs, { window: flakeWindow });
  const failures = summariseFlakeFailures(history);
  const streak = flakeStreak(history);
  const topFailure = failures[0] ?? null;
  const lowConfidence = flake.sampleSize > 0 && flake.sampleSize < 5;
  const quarantineSuggestion = topFailure
    ? `${topFailure.testName} failing intermittently`
    : flake.failed > 0
      ? `Failed ${flake.failed} of ${flake.sampleSize} decided runs`
      : "Reason";
  const quarantined = spec.quarantined === true;

  const specEnv: Record<string, string> = { ...spec.env };

  return (
    <PortalPageShell
      session={session}
      section="specs"
      trailing={spec.name}
      title={spec.name}
      description={
        <span className="font-mono text-xs">
          <Link href={suiteHref} className="hover:underline">
            {spec.suiteKey}
          </Link>
          /{spec.path}
        </span>
      }
      actions={
        <>
          <Button asChild variant="outline">
            <Link href={suiteHref}>Suite</Link>
          </Button>
          <Button asChild variant="outline">
            <Link href={`/dashboard/runs?spec=${encodeURIComponent(spec.id)}`}>
              Run history
            </Link>
          </Button>
          {Array.isArray(spec.metadata.scenario) &&
          spec.metadata.scenario.length > 0 ? (
            <Button asChild variant="outline">
              <Link
                href={`/dashboard/specs/builder?spec=${encodeURIComponent(spec.id)}`}
              >
                Edit steps
              </Link>
            </Button>
          ) : null}
          <Button asChild>
            <Link href={editHref}>Edit spec</Link>
          </Button>
        </>
      }
      error={query.error}
    >
      {spec.description ? (
        <p className="mt-4 text-sm text-neutral-600 dark:text-neutral-400">
          {spec.description}
        </p>
      ) : null}

      <div className="mt-6 rounded-2xl border border-neutral-200 bg-white p-4 dark:border-neutral-800 dark:bg-neutral-900">
        <div className="flex flex-wrap items-center gap-3">
          <StageBadge stage={spec.stage} />
          {spec.lastStatus ? (
            <>
              <RunStatusBadge status={spec.lastStatus} catalog={catalog} />
              <span className="text-xs text-neutral-500 dark:text-neutral-400">
                Last run{" "}
                {spec.lastRunAt ? new Date(spec.lastRunAt).toLocaleString() : "unknown"}
              </span>
            </>
          ) : (
            <span className="text-xs text-neutral-500 dark:text-neutral-400">
              This spec has never run.
            </span>
          )}
          {quarantined ? <Badge variant="warning">Quarantined</Badge> : null}
        </div>

        <div className="mt-4">
          <RunSpecButton
            action={runSpecAction}
            specId={spec.id}
            ready={readiness.ready}
            reason={readiness.reason}
            liveViewUrl={liveViewUrl}
            environments={environments}
          />
        </div>
      </div>

      <SuiteSection
        title="Flake intelligence"
        description={`Flake score over the last ${flake.window} decided runs (passed or failed).`}
      >
        <div className="flex flex-wrap items-center gap-3">
          <Badge variant={flakeBadgeVariant(flakeTone(flake.score))}>
            {formatFlakeScore(flake.score)}
          </Badge>
          {flake.flaky ? <Badge variant="warning">Flaky</Badge> : null}
          <span className="text-xs text-neutral-500 dark:text-neutral-400">
            {flake.failed} failed of {flake.sampleSize} decided{" "}
            {flake.sampleSize === 1 ? "run" : "runs"} ({flake.passed} passed)
          </span>
          {streak ? (
            <span className="text-xs font-medium text-neutral-600 dark:text-neutral-300">
              Last {streak.length} {streak.length === 1 ? "run" : "runs"}{" "}
              {streak.outcome === "failed" ? "failed" : "passed"}
            </span>
          ) : null}
          {lowConfidence ? <Badge variant="default">Small sample</Badge> : null}
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-6">
          <FlakeDonut passed={flake.passed} failed={flake.failed} />
          <div className="min-w-[12rem] flex-1 space-y-2">
            <ul className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
              <li className="flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="h-2 w-2 rounded-full bg-success-500"
                />
                <span className="font-medium tabular-nums text-neutral-700 dark:text-neutral-200">
                  {flake.passed}
                </span>
                <span className="text-neutral-500 dark:text-neutral-400">
                  passed
                </span>
              </li>
              <li className="flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="h-2 w-2 rounded-full bg-error-500"
                />
                <span className="font-medium tabular-nums text-neutral-700 dark:text-neutral-200">
                  {flake.failed}
                </span>
                <span className="text-neutral-500 dark:text-neutral-400">
                  failed
                </span>
              </li>
            </ul>
            {flake.sampleSize > 0 ? (
              <p className="text-xs text-neutral-500 dark:text-neutral-400">
                Showing the {flake.sampleSize} counted{" "}
                {flake.sampleSize === 1 ? "run" : "runs"}. Errored, cancelled,
                unavailable and in-flight runs are excluded.
              </p>
            ) : (
              <p className="text-xs text-neutral-500 dark:text-neutral-400">
                No decided runs yet.
              </p>
            )}
          </div>
        </div>

        {failures.length > 0 || flake.failed > 0 ? (
          <div className="mt-4 rounded-xl border border-neutral-200 bg-neutral-50 p-3 dark:border-neutral-800 dark:bg-neutral-950/40">
            <p className="text-xs font-semibold uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
              Failed tests in this window
            </p>
            {failures.length > 0 ? (
              <ul className="mt-2 space-y-1.5">
                {failures.map((failure) => (
                  <li
                    key={failure.testName}
                    className="flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <span className="min-w-0 break-words font-mono text-neutral-800 dark:text-neutral-200">
                      {failure.testName}
                    </span>
                    <span className="flex shrink-0 items-center gap-2">
                      <Badge variant="error">
                        {failure.failedRuns}{" "}
                        {failure.failedRuns === 1 ? "failure" : "failures"}
                      </Badge>
                      {failure.lastRunId ? (
                        <Link
                          href={`/dashboard/runs/${encodeURIComponent(failure.lastRunId)}`}
                          className="text-primary-700 hover:underline dark:text-primary-300"
                        >
                          Latest failure
                        </Link>
                      ) : null}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-xs text-neutral-500 dark:text-neutral-400">
                Failed test names were not recorded for these runs.
              </p>
            )}
          </div>
        ) : null}

        <div className="mt-5 border-t border-neutral-100 pt-4 dark:border-neutral-800">
          {quarantined ? (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-sm font-medium text-neutral-900 dark:text-neutral-100">
                  Quarantined
                </p>
                <p className="mt-0.5 text-xs text-neutral-500 dark:text-neutral-400">
                  {spec.quarantineReason || "No reason recorded."}
                </p>
              </div>
              <form action={setSpecQuarantineAction}>
                <input type="hidden" name="specId" value={spec.id} />
                <input type="hidden" name="quarantined" value="false" />
                <SubmitButton variant="outline" size="sm" pendingLabel="Updating…">
                  Clear quarantine
                </SubmitButton>
              </form>
            </div>
          ) : (
            <form
              action={setSpecQuarantineAction}
              className="flex flex-wrap items-end gap-3"
            >
              <input type="hidden" name="specId" value={spec.id} />
              <input type="hidden" name="quarantined" value="true" />
              <label className="flex min-w-[14rem] flex-1 flex-col gap-1 text-xs text-neutral-500 dark:text-neutral-400">
                Quarantine reason
                <input
                  type="text"
                  name="reason"
                  placeholder={quarantineSuggestion}
                  className="rounded-lg border border-neutral-300 bg-white px-2 py-1.5 text-xs text-neutral-900 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-100"
                />
              </label>
              <SubmitButton variant="outline" size="sm" pendingLabel="Updating…">
                Quarantine spec
              </SubmitButton>
            </form>
          )}
        </div>
      </SuiteSection>

      <SuiteSection
        title="Test cycle"
        description={
          testCycle?.next ?? "Start a red-green-refactor cycle for this spec."
        }
        action={
          activeCycle ? (
            <Button asChild variant="outline" size="sm">
              <Link href={`/dashboard/cycles/${encodeURIComponent(activeCycle.id)}`}>
                Open cycle
              </Link>
            </Button>
          ) : (
            <form action={startTestCycleAction}>
              <input type="hidden" name="specId" value={spec.id} />
              <SubmitButton variant="outline" size="sm" pendingLabel="Starting…">
                Start test cycle
              </SubmitButton>
            </form>
          )
        }
      >
        {activeCycle ? (
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <TestCycleStatusBadge status={activeCycle.status} />
            <span className="text-xs text-neutral-500 dark:text-neutral-400">
              {activeCycle.specVersion == null
                ? "No version"
                : `Spec version ${activeCycle.specVersion}`}
            </span>
            <Link
              className="font-mono text-[11px] text-primary-700 hover:underline dark:text-primary-300"
              href={`/dashboard/cycles/${encodeURIComponent(activeCycle.id)}`}
            >
              {activeCycle.id}
            </Link>
          </div>
        ) : (
          <p className="text-sm text-neutral-500 dark:text-neutral-400">
            No test cycle yet.
          </p>
        )}
      </SuiteSection>

      <SuiteSection
        title={`Contracts${specContracts.length > 0 ? ` (${specContracts.length})` : ""}`}
        description="Expectations frozen for this spec before implementation."
      >
        {!contractsResult.ok ? (
          <p className="text-sm text-warning-700 dark:text-warning-300">
            {contractsResult.error}
          </p>
        ) : specContracts.length === 0 ? (
          <p className="text-sm text-neutral-500 dark:text-neutral-400">
            No contracts yet. Create one from your agent workflow, then request
            review to see it here.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
                <tr>
                  <th className="px-2 py-2">Contract</th>
                  <th className="px-2 py-2">Kind</th>
                  <th className="px-2 py-2">Status</th>
                  <th className="px-2 py-2">Digest</th>
                  <th className="px-2 py-2">Actions</th>
                </tr>
              </thead>
              <tbody>
                {specContracts.map((contract) => (
                  <tr
                    key={contract.id}
                    className="border-t border-neutral-200 dark:border-neutral-800"
                  >
                    <td className="px-2 py-3">
                      <Link
                        href={`/dashboard/review/contracts/${encodeURIComponent(contract.id)}`}
                        className="font-mono text-xs font-medium text-primary-700 hover:underline dark:text-primary-300"
                      >
                        {contract.kind === "ui-mockup" && contract.manifest?.name
                          ? contract.manifest.name
                          : contract.subject}
                      </Link>
                      {contract.kind === "ui-mockup" && contract.manifest?.name ? (
                        <div className="mt-1 font-mono text-[11px] text-neutral-500 dark:text-neutral-400">
                          {contract.subject}
                        </div>
                      ) : null}
                    </td>
                    <td className="px-2 py-3 text-xs">
                      {CONTRACT_KIND_LABELS[contract.kind]}
                    </td>
                    <td className="px-2 py-3">
                      <Badge variant={contractStatusTone(contract.status)}>
                        {CONTRACT_STATUS_LABELS[contract.status]}
                      </Badge>
                    </td>
                    <td className="px-2 py-3 font-mono text-xs text-neutral-500 dark:text-neutral-400">
                      {contract.digest.slice(0, 12)}…
                    </td>
                    <td className="px-2 py-3">
                      <Button asChild variant="outline" size="sm">
                        <Link
                          href={`/dashboard/review/contracts/${encodeURIComponent(contract.id)}`}
                        >
                          Open
                        </Link>
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SuiteSection>

      <SuiteSection
        title="Integration runs"
        description={
          summary
            ? `${describeRunSummary(summary)} — the newest first.`
            : "This spec has never run."
        }
        action={
          <Button asChild variant="outline" size="sm">
            <Link href={`/dashboard/runs?spec=${encodeURIComponent(spec.id)}`}>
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
            runRows={runRows(runs)}
            statusOptions={catalog.statuses}
            emptyMessage="This spec has never run."
          />
        )}
      </SuiteSection>

      <SuiteSection title="Source & configuration">
        <dl className="grid gap-4 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-xs uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
              Path
            </dt>
            <dd className="mt-1 font-mono text-xs text-neutral-800 dark:text-neutral-200">
              {spec.path}
            </dd>
          </div>
          <div>
            <dt className="text-xs uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
              Size
            </dt>
            <dd className="mt-1 text-xs text-neutral-800 dark:text-neutral-200">
              {spec.sizeBytes} bytes
            </dd>
          </div>
          <div>
            <dt className="text-xs uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
              Version
            </dt>
            <dd className="mt-1 text-xs text-neutral-800 dark:text-neutral-200">
              v{spec.versions[0]?.version ?? 1} of {spec.versions.length || 1}
            </dd>
          </div>
          <div>
            <dt className="text-xs uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
              Last edited
            </dt>
            <dd className="mt-1 text-xs text-neutral-800 dark:text-neutral-200">
              {spec.updatedAt ? new Date(spec.updatedAt).toLocaleString() : "—"}
              {spec.updatedBy ? ` · ${spec.updatedBy}` : ""}
            </dd>
          </div>
        </dl>

        <div className="mt-6">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
            Spec env ({Object.keys(specEnv).length} keys)
          </p>
          <EnvTable env={specEnv} />
        </div>
      </SuiteSection>

      <SuiteSection
        tone="danger"
        title="Delete spec"
        description="Its past runs stay readable."
      >
        <form action={deleteSpecAction}>
          <input type="hidden" name="specId" value={spec.id} />
          <input type="hidden" name="suiteId" value={spec.suiteId} />
          <SubmitButton variant="outline" pendingLabel="Deleting…">
            Delete spec
          </SubmitButton>
        </form>
      </SuiteSection>
    </PortalPageShell>
  );
}

function flakeBadgeVariant(
  tone: ReturnType<typeof flakeTone>,
): BadgeVariant {
  if (tone === "ok") return "success";
  if (tone === "warn") return "warning";
  if (tone === "bad") return "error";
  return "default";
}
