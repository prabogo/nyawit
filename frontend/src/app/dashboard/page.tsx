import type { Metadata } from "next";
import Link from "next/link";

import {
  fetchSuites,
  fetchRunnerStatus,
  fetchRuns,
  fetchSpecs,
} from "@/lib/backend";
import { fetchE2eFlows, fetchE2eFlowRuns } from "@/lib/flow-api";
import { fetchTestCycles } from "@/lib/test-cycle-api";
import { fetchContracts } from "@/lib/contracts-api";
import {
  buildDashboard,
  formatPassRate,
  formatRelativeTime,
  rateTone,
  type AttentionSeverity,
  type DashboardReviewGroup,
  type DashboardSurface,
} from "@/lib/dashboard";
import { formatDuration } from "@/lib/suite";
import { breadcrumbFor } from "@/lib/nav";
import { requirePortalSession } from "@/server/session";
import {
  Badge,
  Card,
  CardBody,
  CardHeader,
  CardTitle,
  MetricCard,
  MetricCardGroup,
  PageHeader,
  type BadgeVariant,
} from "@/components/ui";
import { AppShell } from "@/components/app-shell";
import { SuiteIcon, FlowIcon, IssuesIcon, RunsIcon } from "@/components/icons";
import {
  ActivityChart,
  OutcomeBar,
  OutcomeLegend,
  RateDonut,
} from "@/components/dashboard-charts";

import { signOutOfIdp } from "../login/actions";

export const metadata: Metadata = {
  title: "Dashboard",
};

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const session = await requirePortalSession();

  const [
    suites,
    specs,
    runs,
    flows,
    flowRuns,
    testCycles,
    contracts,
    runner,
  ] = await Promise.all([
    fetchSuites(session.accessToken),
    fetchSpecs(session.accessToken),
    fetchRuns(session.accessToken, { limit: 500 }),
    fetchE2eFlows(session.accessToken),
    fetchE2eFlowRuns(session.accessToken, { limit: 500 }),
    fetchTestCycles(session.accessToken, { limit: 200 }),
    fetchContracts(session.accessToken, { limit: 200 }),
    fetchRunnerStatus(session.accessToken),
  ]);

  const snapshot = buildDashboard({
    suites: suites.ok ? suites.data : [],
    specs: specs.ok ? specs.data : [],
    runs: runs.ok ? runs.data : [],
    flows: flows.ok ? flows.data : [],
    flowRuns: flowRuns.ok ? flowRuns.data : [],
    testCycles: testCycles.ok ? testCycles.data : [],
    contracts: contracts.ok ? contracts.data : [],
    runnerConfigured: runner.ok ? runner.data.runnerConfigured : false,
  });

  const { totals } = snapshot;
  const tone = rateTone(totals.rate);

  return (
    <AppShell
      breadcrumb={breadcrumbFor("dashboard")}
      active="dashboard"
      user={{ name: session.localMode ? "" : session.username }}
      {...(session.localMode ? {} : { signOutAction: signOutOfIdp })}
    >
      <PageHeader
        title="Dashboard"
        description="Suites, flows and runs at a glance."
      />

      <div className="mt-8 grid gap-4 lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)]">
        <Card variant="filled">
          <CardBody className="flex items-center gap-5 pt-6">
            <div className="relative shrink-0">
              <RateDonut rate={totals.rate} tone={tone} />
              <div className="absolute inset-0 flex flex-col items-center justify-center">
                <span className="text-2xl font-bold tabular-nums text-neutral-900 dark:text-neutral-50">
                  {formatPassRate(totals.rate)}
                </span>
                <span className="text-[10px] font-medium uppercase tracking-wide text-neutral-500">
                  pass rate
                </span>
              </div>
            </div>

            <div className="min-w-0">
              <p className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">
                {totals.counts.decided === 0
                  ? "No verdict yet"
                  : `${totals.counts.passed} of ${totals.counts.decided} decided runs passed`}
              </p>
              <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">
                Last run {formatRelativeTime(snapshot.lastRunAt)}
              </p>
              <div className="mt-3">
                <OutcomeBar counts={totals.counts} emptyLabel="Nothing has run yet" />
              </div>
              <OutcomeLegend counts={totals.counts} className="mt-2" />
            </div>
          </CardBody>
        </Card>

        <MetricCardGroup className="content-start">
          <MetricCard
            label="Runs, last 7 days"
            value={totals.thisWeek}
            tone="primary"
            icon={<RunsIcon className="h-5 w-5" />}
          />
          <MetricCard
            label="Failed or errored"
            value={totals.counts.failed + totals.counts.errored}
            tone={totals.counts.failed + totals.counts.errored > 0 ? "error" : "success"}
            icon={<IssuesIcon className="h-5 w-5" />}
          />
          <MetricCard
            label="Never run"
            value={totals.neverRun}
            tone={totals.neverRun > 0 ? "warning" : "default"}
            icon={<SuiteIcon className="h-5 w-5" />}
          />
          <MetricCard
            label="Flow steps"
            value={totals.flowSteps}
            tone="accent"
            icon={<FlowIcon className="h-5 w-5" />}
          />
        </MetricCardGroup>
      </div>

      <Card variant="default" className="mt-6">
        <CardHeader>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <CardTitle className="text-base">Needs attention</CardTitle>
            <span className="text-xs text-neutral-500 dark:text-neutral-400">
              {snapshot.attention.length === 0
                ? "Nothing to do"
                : `${snapshot.attention.length} item${
                    snapshot.attention.length === 1 ? "" : "s"
                  }`}
            </span>
          </div>
        </CardHeader>
        <CardBody>
          {snapshot.attention.length === 0 ? (
            <p className="text-sm text-neutral-600 dark:text-neutral-400">
              Every spec has a green verdict and every connection is configured.
            </p>
          ) : (
            <ul className="divide-y divide-neutral-100 dark:divide-neutral-800">
              {snapshot.attention.map((item) => (
                <li key={item.id}>
                  <Link
                    href={item.href}
                    className="-mx-2 flex items-start gap-3 rounded-lg px-2 py-3 transition hover:bg-neutral-50 dark:hover:bg-neutral-800/60"
                  >
                    <SeverityDot severity={item.severity} />
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium text-neutral-900 dark:text-neutral-100">
                        {item.title}
                      </span>
                      <span className="mt-0.5 block text-xs text-neutral-500 dark:text-neutral-400">
                        {item.detail}
                      </span>
                    </span>
                    <span
                      aria-hidden="true"
                      className="mt-0.5 shrink-0 text-neutral-300 dark:text-neutral-600"
                    >
                      →
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </CardBody>
      </Card>

      <Card variant="default" className="mt-6">
        <CardHeader>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <CardTitle className="text-base">Review queue</CardTitle>
            <Link
              href="/dashboard/review"
              className="text-xs font-medium text-neutral-500 hover:underline dark:text-neutral-400"
            >
              {snapshot.review.total === 0
                ? "Nothing waiting"
                : `${snapshot.review.total} ${snapshot.review.total === 1 ? "item" : "items"} waiting →`}
            </Link>
          </div>
        </CardHeader>
        <CardBody>
          {snapshot.review.groups.length === 0 ? (
            <p className="text-sm text-neutral-600 dark:text-neutral-400">
              No contracts or test cycles are waiting for review.
            </p>
          ) : (
            <ul className="divide-y divide-neutral-100 dark:divide-neutral-800">
              {snapshot.review.groups.map((group) => (
                <li key={group.bucket}>
                  <Link
                    href={group.href}
                    className="-mx-2 flex items-center justify-between gap-3 rounded-lg px-2 py-3 transition hover:bg-neutral-50 dark:hover:bg-neutral-800/60"
                  >
                    <span className="text-sm font-medium text-neutral-900 dark:text-neutral-100">
                      {group.label}
                    </span>
                    <span className="flex items-center gap-2">
                      <Badge variant={reviewGroupVariant(group.bucket)}>
                        {group.count}
                      </Badge>
                      <span
                        aria-hidden="true"
                        className="text-neutral-300 dark:text-neutral-600"
                      >
                        →
                      </span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </CardBody>
      </Card>

      <div className="mt-6 grid gap-4 lg:grid-cols-3">
        {snapshot.surfaces.map((surface) => (
          <SurfaceCard key={surface.id} surface={surface} />
        ))}
      </div>

      <Card variant="default" className="mt-6">
        <CardHeader>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <CardTitle className="text-base">Runs per day</CardTitle>
            <OutcomeLegend counts={totals.counts} />
          </div>
        </CardHeader>
        <CardBody>
          <ActivityChart days={snapshot.activity} />
        </CardBody>
      </Card>

    </AppShell>
  );
}

const SEVERITY_TONE: Record<AttentionSeverity, { dot: string }> = {
  critical: { dot: "bg-error-500" },
  warning: { dot: "bg-warning-500" },
  info: { dot: "bg-neutral-400 dark:bg-neutral-600" },
};

function SeverityDot({ severity }: { severity: AttentionSeverity }) {
  return (
    <span
      aria-hidden="true"
      className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${SEVERITY_TONE[severity].dot}`}
    />
  );
}

function SurfaceCard({ surface }: { surface: DashboardSurface }) {
  const tone = rateTone(surface.rate);

  return (
    <Card variant="filled" hoverable>
      <CardBody className="space-y-3 pt-6">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <Link
              href={surface.href}
              className="text-sm font-semibold text-neutral-900 hover:underline dark:text-neutral-100"
            >
              {surface.name}
            </Link>
            <p className="mt-0.5 text-xs text-neutral-500 dark:text-neutral-400">
              {surface.collections}
            </p>
          </div>
          <Badge variant={rateBadgeVariant(tone)}>{formatPassRate(surface.rate)}</Badge>
        </div>

        <OutcomeBar counts={surface.counts} />

        <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-[11px]">
          <div className="flex items-baseline justify-between gap-2">
            <dt className="text-neutral-500 dark:text-neutral-400">Runs</dt>
            <dd className="tabular-nums font-medium text-neutral-800 dark:text-neutral-200">
              {surface.counts.total}
            </dd>
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <dt className="text-neutral-500 dark:text-neutral-400">Median</dt>
            <dd className="tabular-nums font-medium text-neutral-800 dark:text-neutral-200">
              {formatDuration(surface.medianMs)}
            </dd>
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <dt className="text-neutral-500 dark:text-neutral-400">Last run</dt>
            <dd className="font-medium text-neutral-800 dark:text-neutral-200">
              {formatRelativeTime(surface.lastRunAt)}
            </dd>
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <dt className="text-neutral-500 dark:text-neutral-400">Not executed</dt>
            <dd className="tabular-nums font-medium text-neutral-800 dark:text-neutral-200">
              {surface.counts.notExecuted}
            </dd>
          </div>
        </dl>
      </CardBody>
    </Card>
  );
}

function rateBadgeVariant(
  tone: ReturnType<typeof rateTone>,
): "success" | "warning" | "error" | "default" {
  if (tone === "ok") return "success";
  if (tone === "warn") return "warning";
  if (tone === "bad") return "error";
  return "default";
}

const REVIEW_GROUP_VARIANT: Record<
  DashboardReviewGroup["bucket"],
  BadgeVariant
> = {
  sign_off: "success",
  stale: "warning",
  implement_green: "info",
  refactor: "info",
  write_red: "error",
  contracts: "info",
};

function reviewGroupVariant(
  bucket: DashboardReviewGroup["bucket"],
): BadgeVariant {
  return REVIEW_GROUP_VARIANT[bucket];
}
