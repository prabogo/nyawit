import type {
  Suite,
  RunRef,
  SpecRef,
} from "./backend";
import type { E2eFlowRef, E2eFlowRunRef } from "./flow-api";
import type { Contract } from "./contracts-api";
import { contractQueueGroups } from "./contracts";
import {
  groupCyclesForReview,
  REVIEW_BUCKET_LABELS,
  type TestCycle,
  type TestCycleReviewBucket,
} from "./test-cycle";


export type DashboardOutcome =
  | "passed"
  | "failed"
  | "errored"
  | "notExecuted"
  | "inFlight";

export const DASHBOARD_OUTCOMES: readonly DashboardOutcome[] = [
  "passed",
  "failed",
  "errored",
  "notExecuted",
  "inFlight",
];

const IN_FLIGHT = new Set(["queued", "running"]);
const NOT_EXECUTED = new Set(["unavailable", "cancelled"]);

export function outcomeOf(status: string): DashboardOutcome {
  if (status === "passed") return "passed";
  if (status === "failed") return "failed";
  if (status === "errored") return "errored";
  if (IN_FLIGHT.has(status)) return "inFlight";
  if (NOT_EXECUTED.has(status)) return "notExecuted";
  return "notExecuted";
}

export type OutcomeCounts = {
  total: number;
  passed: number;
  failed: number;
  errored: number;
  notExecuted: number;
  inFlight: number;
  decided: number;
};

export const EMPTY_OUTCOME_COUNTS: OutcomeCounts = {
  total: 0,
  passed: 0,
  failed: 0,
  errored: 0,
  notExecuted: 0,
  inFlight: 0,
  decided: 0,
};

export function countOutcomes(
  runs: readonly { status: string }[],
): OutcomeCounts {
  const counts: OutcomeCounts = { ...EMPTY_OUTCOME_COUNTS };

  for (const run of runs) {
    counts.total += 1;
    counts[outcomeOf(run.status)] += 1;
  }

  counts.decided = counts.passed + counts.failed + counts.errored;
  return counts;
}

export function passRate(counts: OutcomeCounts): number | null {
  if (counts.decided === 0) return null;
  return counts.passed / counts.decided;
}

export function formatPassRate(rate: number | null): string {
  if (rate === null || !Number.isFinite(rate)) return "—";
  return `${Math.round(rate * 100)}%`;
}

export function rateTone(rate: number | null): "ok" | "warn" | "bad" | "muted" {
  if (rate === null) return "muted";
  if (rate >= 0.9) return "ok";
  if (rate >= 0.7) return "warn";
  return "bad";
}

export const DEFAULT_FLAKE_WINDOW = 20;

export type FlakeRun = {
  status: string;
  createdAt?: string | null;
};

export type FlakeSummary = {
  score: number | null;
  flaky: boolean;
  window: number;
  sampleSize: number;
  passed: number;
  failed: number;
};

export function normaliseFlakeWindow(value: number | null | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return DEFAULT_FLAKE_WINDOW;
  }
  return Math.max(1, Math.floor(value));
}

export function computeFlakeSummary(
  runs: readonly FlakeRun[],
  options: { window?: number } = {},
): FlakeSummary {
  const window = normaliseFlakeWindow(options.window);

  const statuses = runs
    .map((run, index) => {
      const time = run.createdAt ? Date.parse(run.createdAt) : Number.NaN;
      return { run, index, time: Number.isNaN(time) ? -Infinity : time };
    })
    .sort((a, b) => b.time - a.time || a.index - b.index)
    .map((entry) => entry.run.status)
    .filter((status) => status === "passed" || status === "failed")
    .slice(0, window);

  const passed = statuses.filter((status) => status === "passed").length;
  const failed = statuses.filter((status) => status === "failed").length;
  const sampleSize = passed + failed;

  return {
    score: sampleSize === 0 ? null : failed / sampleSize,
    flaky: passed > 0 && failed > 0,
    window,
    sampleSize,
    passed,
    failed,
  };
}

export function flakeScore(
  runs: readonly FlakeRun[],
  options: { window?: number } = {},
): number | null {
  return computeFlakeSummary(runs, options).score;
}

export function isSpecFlaky(
  runs: readonly FlakeRun[],
  options: { window?: number } = {},
): boolean {
  return computeFlakeSummary(runs, options).flaky;
}

export function formatFlakeScore(score: number | null | undefined): string {
  if (score === null || score === undefined || !Number.isFinite(score)) {
    return "—";
  }
  return `${Math.round(score * 100)}%`;
}

export function flakeTone(
  score: number | null | undefined,
): "ok" | "warn" | "bad" | "muted" {
  if (score === null || score === undefined || !Number.isFinite(score)) {
    return "muted";
  }
  if (score <= 0.05) return "ok";
  if (score <= 0.2) return "warn";
  return "bad";
}

export type SpecHistoryPoint = {
  id: string;
  index: number;
  status: string;
  outcome: DashboardOutcome;
  createdAt: string | null;
  label: string;
  durationMs: number | null;
  totalTests: number;
  passedTests: number;
  failedTests: number;
  failedTestName: string | null;
};

function newestFirst<T extends { createdAt?: string | null }>(
  runs: readonly T[],
): T[] {
  return runs
    .map((run, index) => {
      const time = run.createdAt ? Date.parse(run.createdAt) : Number.NaN;
      return { run, index, time: Number.isNaN(time) ? -Infinity : time };
    })
    .sort((a, b) => b.time - a.time || a.index - b.index)
    .map((entry) => entry.run);
}

function toSpecHistoryPoint(run: RunRef, index: number): SpecHistoryPoint {
  const createdAt = run.createdAt ?? null;
  const date = createdAt ? new Date(createdAt) : null;
  const validDate = date && !Number.isNaN(date.getTime()) ? date : null;

  return {
    id: run.id,
    index,
    status: run.status,
    outcome: outcomeOf(run.status),
    createdAt,
    label: validDate
      ? `${String(validDate.getUTCMonth() + 1).padStart(2, "0")}/${String(
          validDate.getUTCDate(),
        ).padStart(2, "0")}`
      : "—",
    durationMs: run.durationMs ?? null,
    totalTests: run.totalTests ?? 0,
    passedTests: run.passedTests ?? 0,
    failedTests: run.failedTests ?? 0,
    failedTestName: run.failedTestName ?? null,
  };
}

export function buildSpecHistory(
  runs: readonly RunRef[],
  options: { limit?: number } = {},
): SpecHistoryPoint[] {
  const limit = Math.max(1, Math.floor(options.limit ?? 30));
  const ordered = newestFirst(runs).slice(0, limit).reverse();
  return ordered.map(toSpecHistoryPoint);
}

export function buildFlakeHistory(
  runs: readonly RunRef[],
  options: { window?: number } = {},
): SpecHistoryPoint[] {
  const window = normaliseFlakeWindow(options.window);
  const ordered = newestFirst(runs)
    .filter((run) => run.status === "passed" || run.status === "failed")
    .slice(0, window)
    .reverse();
  return ordered.map(toSpecHistoryPoint);
}

export type FlakeFailureGroup = {
  testName: string;
  failedRuns: number;
  lastRunId: string | null;
  lastFailedAt: string | null;
};

export function summariseFlakeFailures(
  points: readonly SpecHistoryPoint[],
): FlakeFailureGroup[] {
  const groups = new Map<string, FlakeFailureGroup>();

  for (const point of points) {
    if (point.outcome !== "failed") continue;
    const testName = point.failedTestName?.trim() || "Unknown test";
    const existing = groups.get(testName);
    if (!existing) {
      groups.set(testName, {
        testName,
        failedRuns: 1,
        lastRunId: point.id,
        lastFailedAt: point.createdAt,
      });
      continue;
    }

    existing.failedRuns += 1;
    const existingTime = existing.lastFailedAt ? Date.parse(existing.lastFailedAt) : -Infinity;
    const pointTime = point.createdAt ? Date.parse(point.createdAt) : -Infinity;
    if (pointTime >= existingTime) {
      existing.lastRunId = point.id;
      existing.lastFailedAt = point.createdAt;
    }
  }

  return [...groups.values()].sort(
    (a, b) =>
      b.failedRuns - a.failedRuns ||
      (b.lastFailedAt ?? "").localeCompare(a.lastFailedAt ?? "") ||
      a.testName.localeCompare(b.testName),
  );
}

export function flakeStreak(
  points: readonly SpecHistoryPoint[],
): { outcome: DashboardOutcome; length: number } | null {
  const latest = points.at(-1);
  if (!latest) return null;

  let length = 0;
  for (let index = points.length - 1; index >= 0; index -= 1) {
    if (points[index]!.outcome !== latest.outcome) break;
    length += 1;
  }

  return { outcome: latest.outcome, length };
}

export function specHistory(
  runs: readonly RunRef[],
  options: { limit?: number } = {},
): SpecHistoryPoint[] {
  return buildSpecHistory(runs, options);
}

export function medianDurationMs(
  values: readonly (number | null | undefined)[],
): number | null {
  const usable = values
    .filter((value): value is number => typeof value === "number")
    .filter((value) => Number.isFinite(value) && value >= 0)
    .sort((a, b) => a - b);

  if (usable.length === 0) return null;

  const middle = Math.floor(usable.length / 2);
  const median =
    usable.length % 2 === 0
      ? (usable[middle - 1] + usable[middle]) / 2
      : usable[middle];

  return Math.round(median);
}

export function formatRelativeTime(
  iso: string | null | undefined,
  now: Date = new Date(),
): string {
  if (!iso) return "—";

  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return "—";

  const seconds = Math.max(0, Math.floor((now.getTime() - then) / 1000));
  if (seconds < 60) return "just now";

  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;

  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;

  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;

  const months = Math.floor(days / 30);
  return `${months}mo ago`;
}

function isoDay(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date.toISOString().slice(0, 10);
}

export type ActivityDay = {
  iso: string;
  label: string;
  counts: OutcomeCounts;
};

export function activityByDay(
  runs: readonly { status: string; createdAt: string | null }[],
  options: { days?: number; now?: Date } = {},
): ActivityDay[] {
  const days = Math.max(1, Math.floor(options.days ?? 14));
  const now = options.now ?? new Date();

  const buckets = new Map<string, { status: string }[]>();

  for (let offset = days - 1; offset >= 0; offset -= 1) {
    const day = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - offset),
    );
    buckets.set(day.toISOString().slice(0, 10), []);
  }

  for (const run of runs) {
    const day = isoDay(run.createdAt);
    if (!day) continue;
    const bucket = buckets.get(day);
    if (bucket) bucket.push(run);
  }

  return [...buckets.entries()].map(([iso, dayRuns]) => ({
    iso,
    label: `${iso.slice(5, 7)}/${iso.slice(8, 10)}`,
    counts: countOutcomes(dayRuns),
  }));
}

export type AttentionSeverity = "critical" | "warning" | "info";

export type AttentionItem = {
  id: string;
  severity: AttentionSeverity;
  title: string;
  detail: string;
  href: string;
};

const SEVERITY_ORDER: Record<AttentionSeverity, number> = {
  critical: 0,
  warning: 1,
  info: 2,
};

export function nameList(names: readonly string[], limit = 3): string {
  if (names.length <= limit) return names.join(", ");
  return `${names.slice(0, limit).join(", ")} +${names.length - limit} more`;
}

function plural(count: number, singular: string, pluralForm?: string): string {
  return count === 1 ? singular : (pluralForm ?? `${singular}s`);
}

export type DashboardSurfaceId = "suites" | "flows";

export type DashboardSurface = {
  id: DashboardSurfaceId;
  name: string;
  href: string;
  collections: string;
  counts: OutcomeCounts;
  rate: number | null;
  medianMs: number | null;
  lastRunAt: string | null;
  lastStatus: string | null;
};

export type DashboardReviewBucket = TestCycleReviewBucket | "contracts";

export type DashboardReviewGroup = {
  bucket: DashboardReviewBucket;
  label: string;
  count: number;
  href: string;
};

export type DashboardReviewQueue = {
  total: number;
  groups: DashboardReviewGroup[];
};

export function buildReviewQueue(
  cycles: readonly TestCycle[],
  contracts: readonly Contract[] = [],
): DashboardReviewQueue {
  const awaitingContracts = contractQueueGroups(contracts).awaitingReview.length;
  const groups: DashboardReviewGroup[] = [
    ...(awaitingContracts > 0
      ? [
          {
            bucket: "contracts" as const,
            label: "Contracts awaiting review",
            count: awaitingContracts,
            href: "/dashboard/review",
          },
        ]
      : []),
    ...groupCyclesForReview(cycles).map((group) => ({
      bucket: group.bucket,
      label: REVIEW_BUCKET_LABELS[group.bucket],
      count: group.cycles.length,
      href: "/dashboard/review",
    })),
  ];

  return {
    total: groups.reduce((total, group) => total + group.count, 0),
    groups,
  };
}

export type DashboardInput = {
  suites: readonly Suite[];
  specs: readonly SpecRef[];
  runs: readonly RunRef[];
  flows: readonly E2eFlowRef[];
  flowRuns: readonly E2eFlowRunRef[];
  testCycles?: readonly TestCycle[];
  contracts?: readonly Contract[];
  runnerConfigured: boolean;
  now?: Date;
};

export type DashboardSnapshot = {
  totals: {
    runs: number;
    counts: OutcomeCounts;
    rate: number | null;
    thisWeek: number;
    neverRun: number;
    flowSteps: number;
    flakySpecs: number;
    quarantinedSpecs: number;
  };
  surfaces: DashboardSurface[];
  activity: ActivityDay[];
  attention: AttentionItem[];
  review: DashboardReviewQueue;
  lastRunAt: string | null;
};

type RunLike = {
  status: string;
  createdAt: string | null;
  durationMs: number | null;
};

function latestRun<T extends RunLike>(runs: readonly T[]): T | null {
  let latest: T | null = null;
  let latestTime = -Infinity;

  for (const run of runs) {
    const time = run.createdAt ? new Date(run.createdAt).getTime() : NaN;
    if (Number.isNaN(time)) continue;
    if (time > latestTime) {
      latest = run;
      latestTime = time;
    }
  }

  return latest;
}

function buildSurface(
  base: Pick<DashboardSurface, "id" | "name" | "href" | "collections">,
  runs: readonly RunLike[],
): DashboardSurface {
  const counts = countOutcomes(runs);
  const latest = latestRun(runs);

  return {
    ...base,
    counts,
    rate: passRate(counts),
    medianMs: medianDurationMs(runs.map((run) => run.durationMs)),
    lastRunAt: latest?.createdAt ?? null,
    lastStatus: latest?.status ?? null,
  };
}

export function buildDashboard(input: DashboardInput): DashboardSnapshot {
  const now = input.now ?? new Date();
  const weekAgo = now.getTime() - 7 * 24 * 60 * 60 * 1000;

  const allRuns: RunLike[] = [
    ...input.runs,
    ...input.flowRuns,
  ];

  const counts = countOutcomes(allRuns);
  const thisWeek = allRuns.filter((run) => {
    const time = run.createdAt ? new Date(run.createdAt).getTime() : NaN;
    return !Number.isNaN(time) && time >= weekAgo;
  }).length;

  const neverRunSpecs = input.specs.filter((spec) => !spec.lastStatus).length;
  const flakySpecs = input.specs.filter((spec) => spec.flaky === true).length;
  const quarantinedSpecs = input.specs.filter((spec) => spec.quarantined === true).length;
  const runnableFlows = input.flows.filter((flow) => flow.stepCount > 0);
  const neverRunFlows = runnableFlows.filter((flow) => !flow.lastStatus).length;

  const surfaces: DashboardSurface[] = [
    buildSurface(
      {
        id: "suites",
        name: "Suites",
        href: "/dashboard/suites",
        collections: `${input.suites.length} ${plural(
          input.suites.length,
          "suite",
        )} · ${input.specs.length} ${plural(input.specs.length, "spec")}`,
      },
      input.runs,
    ),
    buildSurface(
      {
        id: "flows",
        name: "E2E flows",
        href: "/dashboard/flows",
        collections: `${input.flows.length} ${plural(
          input.flows.length,
          "flow",
        )} · ${runnableFlows.reduce((total, flow) => total + flow.stepCount, 0)} ${plural(
          runnableFlows.reduce((total, flow) => total + flow.stepCount, 0),
          "step",
        )}`,
      },
      input.flowRuns,
    ),
  ];

  const lastRunAt =
    [
      ...input.runs,
      ...input.flowRuns,
    ]
      .map((run) => run.createdAt)
      .filter((value): value is string => Boolean(value))
      .sort()
      .at(-1) ?? null;

  const testCycles = input.testCycles ?? [];
  const review = buildReviewQueue(testCycles, input.contracts ?? []);
  const staleCycles = testCycles.filter((cycle) => cycle.status === "stale").length;
  const awaitingSignoff = testCycles.filter(
    (cycle) => cycle.status === "complete" && !cycle.signedOff,
  ).length;

  return {
    totals: {
      runs: counts.total,
      counts,
      rate: passRate(counts),
      thisWeek,
      neverRun: neverRunSpecs + neverRunFlows,
      flowSteps: runnableFlows.reduce((total, flow) => total + flow.stepCount, 0),
      flakySpecs,
      quarantinedSpecs,
    },
    surfaces,
    activity: activityByDay(allRuns, { days: 14, now }),
    attention: buildAttention(input, {
      neverRunSpecs,
      neverRunFlows,
      staleCycles,
      awaitingSignoff,
    }),
    review,
    lastRunAt,
  };
}

function buildAttention(
  input: DashboardInput,
  neverRun: {
    neverRunSpecs: number;
    neverRunFlows: number;
    staleCycles: number;
    awaitingSignoff: number;
  },
): AttentionItem[] {
  const items: AttentionItem[] = [];

  if (!input.runnerConfigured) {
    items.push({
      id: "runner",
      severity: "critical",
      title: "No runner configured",
      detail: "Set RUNNER_URL. Specs and flow steps record as not executed.",
      href: "/dashboard/suites",
    });
  }

  const redSpecs = input.specs.filter(
    (spec) => spec.lastStatus === "failed" || spec.lastStatus === "errored",
  );
  if (redSpecs.length > 0) {
    items.push({
      id: "specs-red",
      severity: "critical",
      title: `${redSpecs.length} ${plural(
        redSpecs.length,
        "spec",
      )} did not pass`,
      detail: nameList(redSpecs.map((spec) => spec.name)),
      href: "/dashboard/specs",
    });
  }

  const quarantinedSpecs = input.specs.filter((spec) => spec.quarantined === true);
  if (quarantinedSpecs.length > 0) {
    items.push({
      id: "specs-quarantined",
      severity: "warning",
      title: `${quarantinedSpecs.length} ${plural(
        quarantinedSpecs.length,
        "spec",
      )} quarantined`,
      detail: nameList(quarantinedSpecs.map((spec) => spec.name)),
      href: "/dashboard/specs",
    });
  }

  const flakySpecs = input.specs.filter(
    (spec) => spec.flaky === true && spec.quarantined !== true,
  );
  if (flakySpecs.length > 0) {
    items.push({
      id: "specs-flaky",
      severity: "warning",
      title: `${flakySpecs.length} flaky ${plural(flakySpecs.length, "spec")}`,
      detail: nameList(
        flakySpecs.map(
          (spec) =>
            `${spec.name} (${formatFlakeScore(spec.flakeScore)})`,
        ),
      ),
      href: "/dashboard/specs",
    });
  }

  const redFlows = input.flows.filter(
    (flow) => flow.lastStatus === "failed" || flow.lastStatus === "errored",
  );
  if (redFlows.length > 0) {
    items.push({
      id: "flows-red",
      severity: "critical",
      title: `${redFlows.length} ${plural(redFlows.length, "flow")} did not pass`,
      detail: nameList(redFlows.map((flow) => flow.name)),
      href: "/dashboard/flows",
    });
  }

  if (neverRun.neverRunSpecs > 0) {
    items.push({
      id: "specs-never-run",
      severity: "info",
      title: `${neverRun.neverRunSpecs} ${plural(
        neverRun.neverRunSpecs,
        "spec",
      )} never run`,
      detail: "No verdict yet — they are not evidence either way.",
      href: "/dashboard/specs",
    });
  }

  if (neverRun.neverRunFlows > 0) {
    items.push({
      id: "flows-never-run",
      severity: "info",
      title: `${neverRun.neverRunFlows} ${plural(
        neverRun.neverRunFlows,
        "flow",
      )} never run`,
      detail: "A flow with no run has no verdict.",
      href: "/dashboard/flows",
    });
  }

  if (neverRun.staleCycles > 0) {
    items.push({
      id: "test-cycles-stale",
      severity: "warning",
      title: `${neverRun.staleCycles} stale ${plural(
        neverRun.staleCycles,
        "test cycle",
      )}`,
      detail: "The spec changed after red. Restart with a fresh red run.",
      href: "/dashboard/review",
    });
  }

  if (neverRun.awaitingSignoff > 0) {
    items.push({
      id: "test-cycles-signoff",
      severity: "info",
      title: `${neverRun.awaitingSignoff} ${plural(
        neverRun.awaitingSignoff,
        "test cycle",
      )} ready to sign-off`,
      detail: "Green runs waiting for a human decision.",
      href: "/dashboard/review",
    });
  }

  return items
    .map((item, index) => ({ item, index }))
    .sort(
      (a, b) =>
        SEVERITY_ORDER[a.item.severity] - SEVERITY_ORDER[b.item.severity] ||
        a.index - b.index,
    )
    .map(({ item }) => item);
}
