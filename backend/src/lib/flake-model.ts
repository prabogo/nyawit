import type { RunRef } from "./suite-model";

export const DEFAULT_FLAKE_WINDOW = 20;

export type FlakeRun = Pick<RunRef, "status"> &
  Partial<Pick<RunRef, "createdAt" | "id" | "durationMs">>;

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

function isDecidedFlakeRun(status: string): boolean {
  return status === "passed" || status === "failed";
}

export function computeFlakeSummary(
  runs: readonly FlakeRun[],
  options: { window?: number } = {},
): FlakeSummary {
  const window = normaliseFlakeWindow(options.window);

  const ordered = runs
    .map((run, index) => {
      const time = run.createdAt ? Date.parse(run.createdAt) : Number.NaN;
      return { run, index, time: Number.isNaN(time) ? -Infinity : time };
    })
    .sort((a, b) => b.time - a.time || a.index - b.index)
    .map((entry) => entry.run.status)
    .filter(isDecidedFlakeRun)
    .slice(0, window);

  const passed = ordered.filter((status) => status === "passed").length;
  const failed = ordered.filter((status) => status === "failed").length;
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

export function flakeSummaryFromCounts(input: {
  passed: number;
  failed: number;
  window?: number;
}): FlakeSummary {
  const window = normaliseFlakeWindow(input.window);
  const passed = Math.max(0, Math.floor(input.passed));
  const failed = Math.max(0, Math.floor(input.failed));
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
