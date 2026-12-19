import Link from "next/link";

import {
  countOutcomes,
  type OutcomeCounts,
  type DashboardOutcome,
  type SpecHistoryPoint,
} from "@/lib/dashboard";


export const OUTCOME_STYLE: Record<
  DashboardOutcome,
  { label: string; bar: string; dot: string; text: string }
> = {
  passed: {
    label: "Passed",
    bar: "fill-success-500",
    dot: "bg-success-500",
    text: "text-success-700 dark:text-success-300",
  },
  failed: {
    label: "Failed",
    bar: "fill-error-500",
    dot: "bg-error-500",
    text: "text-error-700 dark:text-error-300",
  },
  errored: {
    label: "Errored",
    bar: "fill-warning-500",
    dot: "bg-warning-500",
    text: "text-warning-700 dark:text-warning-300",
  },
  notExecuted: {
    label: "Not executed",
    bar: "fill-neutral-300 dark:fill-neutral-600",
    dot: "bg-neutral-300 dark:bg-neutral-600",
    text: "text-neutral-500 dark:text-neutral-400",
  },
  inFlight: {
    label: "In flight",
    bar: "fill-info-500",
    dot: "bg-info-500",
    text: "text-info-700 dark:text-info-300",
  },
};

const BAR_ORDER: readonly DashboardOutcome[] = [
  "passed",
  "failed",
  "errored",
  "notExecuted",
  "inFlight",
];

export function OutcomeBar({
  counts,
  height = 10,
  emptyLabel = "No runs",
}: {
  counts: OutcomeCounts;
  height?: number;
  emptyLabel?: string;
}) {
  const total = counts.total;

  if (total === 0) {
    return (
      <div
        className="flex items-center justify-center rounded-full bg-neutral-100 text-[10px] font-medium text-neutral-400 dark:bg-neutral-800 dark:text-neutral-500"
        style={{ height }}
      >
        {emptyLabel}
      </div>
    );
  }

  const width = 1000;

  const segments = BAR_ORDER.reduce<{ outcome: DashboardOutcome; x: number; width: number }[]>(
    (accumulated, outcome) => {
      const value = counts[outcome];
      if (value === 0) return accumulated;

      const previous = accumulated.at(-1);
      const x = previous ? previous.x + previous.width : 0;
      return [...accumulated, { outcome, x, width: (value / total) * width }];
    },
    [],
  );

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      className="h-[10px] w-full overflow-hidden rounded-full"
      aria-hidden="true"
    >
      {segments.map((segment) => (
        <rect
          key={segment.outcome}
          x={segment.x}
          y={0}
          width={segment.width}
          height={height}
          className={OUTCOME_STYLE[segment.outcome].bar}
        />
      ))}
    </svg>
  );
}

export function OutcomeLegend({
  counts,
  className = "",
}: {
  counts: OutcomeCounts;
  className?: string;
}) {
  if (counts.total === 0) return null;

  return (
    <ul className={`flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] ${className}`}>
      {BAR_ORDER.filter((outcome) => counts[outcome] > 0).map((outcome) => (
        <li key={outcome} className="flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className={`h-1.5 w-1.5 rounded-full ${OUTCOME_STYLE[outcome].dot}`}
          />
          <span className="tabular-nums font-medium text-neutral-700 dark:text-neutral-200">
            {counts[outcome]}
          </span>
          <span className="text-neutral-500 dark:text-neutral-400">
            {OUTCOME_STYLE[outcome].label.toLowerCase()}
          </span>
        </li>
      ))}
    </ul>
  );
}

export function RateDonut({
  rate,
  tone = "ok",
  size = 132,
  stroke = 12,
}: {
  rate: number | null;
  tone?: "ok" | "warn" | "bad" | "muted";
  size?: number;
  stroke?: number;
}) {
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const filled = rate === null ? 0 : Math.max(0, Math.min(1, rate)) * circumference;

  const strokeClass =
    tone === "ok"
      ? "stroke-success-500"
      : tone === "warn"
        ? "stroke-warning-500"
        : tone === "bad"
          ? "stroke-error-500"
          : "stroke-neutral-300 dark:stroke-neutral-700";

  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      className="shrink-0"
      aria-hidden="true"
    >
      <circle
        cx={size / 2}
        cy={size / 2}
        r={radius}
        fill="none"
        strokeWidth={stroke}
        className="stroke-neutral-100 dark:stroke-neutral-800"
      />
      {filled > 0 ? (
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={`${filled} ${circumference - filled}`}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
          className={strokeClass}
        />
      ) : null}
    </svg>
  );
}

export type FlakeDonutSegment = {
  key: "passed" | "failed";
  value: number;
  className: string;
};

function donutArcs(
  segments: readonly FlakeDonutSegment[],
  total: number,
  circumference: number,
): { key: "passed" | "failed"; length: number; offset: number; className: string }[] {
  if (total <= 0) return [];
  const arcs: {
    key: "passed" | "failed";
    length: number;
    offset: number;
    className: string;
  }[] = [];
  let offset = 0;

  for (const segment of segments) {
    if (segment.value <= 0) continue;
    const length = (segment.value / total) * circumference;
    arcs.push({
      key: segment.key,
      length,
      offset,
      className: segment.className,
    });
    offset += length;
  }

  return arcs;
}

export function FlakeDonut({
  passed,
  failed,
  size = 132,
  stroke = 14,
}: {
  passed: number;
  failed: number;
  size?: number;
  stroke?: number;
}) {
  const total = passed + failed;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const arcs = donutArcs(
    [
      { key: "passed", value: passed, className: "stroke-success-500" },
      { key: "failed", value: failed, className: "stroke-error-500" },
    ],
    total,
    circumference,
  );

  return (
    <div
      role="img"
      aria-label={`Flake breakdown: ${passed} passed, ${failed} failed`}
      className="relative shrink-0"
      style={{ width: size, height: size }}
    >
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        aria-hidden="true"
      >
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          strokeWidth={stroke}
          className="stroke-neutral-100 dark:stroke-neutral-800"
        />
        {arcs.map((arc) => (
          <circle
            key={arc.key}
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            strokeWidth={stroke}
            strokeDasharray={`${arc.length} ${circumference - arc.length}`}
            strokeDashoffset={-arc.offset}
            transform={`rotate(-90 ${size / 2} ${size / 2})`}
            className={arc.className}
          />
        ))}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-xl font-semibold tabular-nums text-neutral-900 dark:text-neutral-100">
          {passed}/{total}
        </span>
        <span className="text-[10px] uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
          passed
        </span>
      </div>
    </div>
  );
}

export type ActivityColumn = {
  label: string;
  counts: OutcomeCounts;
};

const OUTCOME_MARKER: Record<DashboardOutcome, string> = {
  passed: "✓",
  failed: "✕",
  errored: "!",
  notExecuted: "–",
  inFlight: "…",
};

const OUTCOME_MARKER_TEXT: Record<DashboardOutcome, string> = {
  passed: "text-white",
  failed: "text-white",
  errored: "text-white",
  notExecuted: "text-neutral-700 dark:text-neutral-100",
  inFlight: "text-white",
};

function formatRunDuration(durationMs: number | null): string {
  if (durationMs === null || durationMs <= 0) return "";
  if (durationMs >= 60_000) return `${(durationMs / 60_000).toFixed(1)}m`;
  return `${(durationMs / 1000).toFixed(1)}s`;
}

function historyLabels(points: readonly SpecHistoryPoint[]): string[] {
  const labels: string[] = [];
  let previous: string | null = null;

  for (let index = 0; index < points.length; index += 1) {
    const point = points[index]!;
    const wanted =
      index === 0 || index === points.length - 1 || index % 5 === 0;
    if (!wanted || point.label === previous) {
      labels.push("");
      continue;
    }
    previous = point.label;
    labels.push(point.label);
  }

  return labels;
}

export function SpecHistoryChart({
  points,
  height = 120,
}: {
  points: readonly SpecHistoryPoint[];
  height?: number;
}) {
  if (points.length === 0) {
    return (
      <p className="text-sm text-neutral-500 dark:text-neutral-400">
        No decided runs yet.
      </p>
    );
  }

  const counts = countOutcomes(points);
  const tileSize = Math.max(24, Math.min(44, Math.round(height / 3)));

  const labels = historyLabels(points);

  return (
    <div className="w-full">
      <div className="overflow-x-auto pb-1">
        <ol
          className="flex w-max items-start gap-1.5"
          aria-label={`Spec run history over the last ${points.length} decided runs, oldest to newest`}
        >
          {points.map((point, index) => {
            const style = OUTCOME_STYLE[point.outcome];
            const duration = formatRunDuration(point.durationMs);
            const detail = `${point.label} · ${style.label.toLowerCase()} · ${point.passedTests}/${point.totalTests} passed${
              point.failedTests > 0 ? ` · ${point.failedTests} failed` : ""
            }${point.failedTestName ? ` (${point.failedTestName})` : ""}${
              duration ? ` · ${duration}` : ""
            }`;

            return (
              <li
                key={point.id}
                className="flex flex-col items-center gap-1.5"
                style={{ width: tileSize }}
              >
                <Link
                  href={`/dashboard/runs/${encodeURIComponent(point.id)}`}
                  title={detail}
                  aria-label={`${detail}. Open run`}
                  className="group flex flex-col items-center gap-1.5 rounded-md focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
                >
                  <span
                    className={`flex items-center justify-center rounded-md text-xs font-semibold transition-transform group-hover:scale-105 ${style.dot} ${OUTCOME_MARKER_TEXT[point.outcome]}`}
                    style={{ height: tileSize, width: tileSize }}
                  >
                    {OUTCOME_MARKER[point.outcome]}
                  </span>
                  <span className="h-3.5 w-full truncate text-center text-[10px] text-neutral-400">
                    {labels[index]}
                  </span>
                </Link>
              </li>
            );
          })}
        </ol>
      </div>

      <div className="mt-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <OutcomeLegend counts={counts} />
        <span className="text-[11px] text-neutral-500 dark:text-neutral-400">
          Oldest → newest · click a run to inspect
        </span>
      </div>
    </div>
  );
}

export function ActivityChart({
  days,
  height = 120,
  barSize = 62,
}: {
  days: readonly ActivityColumn[];
  height?: number;
  barSize?: number;
}) {
  const gap = 34;
  const width = Math.max(1, days.length) * (barSize + gap);
  const peak = Math.max(1, ...days.map((day) => day.counts.total));
  const labelHeight = 22;

  return (
    <div className="w-full">
      <svg
        viewBox={`0 0 ${width} ${height + labelHeight}`}
        preserveAspectRatio="none"
        className="h-auto w-full"
        role="img"
        aria-label={`Runs per day over the last ${days.length} days`}
      >
        <line
          x1={0}
          y1={height}
          x2={width}
          y2={height}
          className="stroke-neutral-200 dark:stroke-neutral-800"
          strokeWidth={1}
        />

        {days.map((day, index) => {
          const x = index * (barSize + gap);
          let y = height;

          return (
            <g key={day.label}>
              {BAR_ORDER.map((outcome) => {
                const value = day.counts[outcome];
                if (value === 0) return null;
                const segment = (value / peak) * (height - 8);
                y -= segment;
                return (
                  <rect
                    key={outcome}
                    x={x}
                    y={y}
                    width={barSize}
                    height={segment}
                    rx={2}
                    className={OUTCOME_STYLE[outcome].bar}
                  >
                    <title>
                      {`${day.label}: ${value} ${OUTCOME_STYLE[outcome].label.toLowerCase()}`}
                    </title>
                  </rect>
                );
              })}

              {day.counts.total === 0 ? (
                <circle
                  cx={x + barSize / 2}
                  cy={height - 4}
                  r={2}
                  className="fill-neutral-200 dark:fill-neutral-700"
                />
              ) : null}

              <text
                x={x + barSize / 2}
                y={height + 16}
                fontSize={11}
                textAnchor="middle"
                className="fill-neutral-400"
              >
                {day.label}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
