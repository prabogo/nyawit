import { describe, expect, it } from "bun:test";

import {
  computeFlakeSummary,
  flakeScore,
  flakeSummaryFromCounts,
  isSpecFlaky,
  normaliseFlakeWindow,
} from "../src/lib/flake-model";
import type { RunStatus } from "../src/lib/suite-model";

function run(
  status: RunStatus,
  createdAt: string,
): { status: RunStatus; createdAt: string } {
  return { status, createdAt };
}

describe("flake model", () => {
  it("scores failed runs over the last N completed runs", () => {
    const summary = computeFlakeSummary(
      [
        run("passed", "2026-03-01T10:00:00.000Z"),
        run("failed", "2026-03-01T11:00:00.000Z"),
        run("passed", "2026-03-01T12:00:00.000Z"),
        run("failed", "2026-03-01T13:00:00.000Z"),
      ],
      { window: 3 },
    );

    expect(summary.sampleSize).toBe(3);
    expect(summary.passed).toBe(1);
    expect(summary.failed).toBe(2);
    expect(summary.score).toBeCloseTo(2 / 3);
    expect(summary.flaky).toBe(true);
  });

  it("ignores non-decided runs and sorts oldest to newest before slicing", () => {
    const summary = computeFlakeSummary(
      [
        run("failed", "2026-03-01T13:00:00.000Z"),
        run("unavailable", "2026-03-01T12:00:00.000Z"),
        run("errored", "2026-03-01T11:00:00.000Z"),
        run("passed", "2026-03-01T10:00:00.000Z"),
        run("passed", "2026-03-01T09:00:00.000Z"),
      ],
      { window: 2 },
    );

    expect(summary.sampleSize).toBe(2);
    expect(summary.passed).toBe(1);
    expect(summary.failed).toBe(1);
    expect(summary.score).toBe(0.5);
  });

  it("returns null score and no flake when nothing is decided", () => {
    const summary = computeFlakeSummary([run("errored", "2026-03-01T10:00:00.000Z")]);
    expect(summary.score).toBeNull();
    expect(summary.flaky).toBe(false);
    expect(flakeScore([])).toBeNull();
    expect(isSpecFlaky([])).toBe(false);
  });

  it("does not call a consistently failing spec flaky", () => {
    const runs = [
      run("failed", "2026-03-01T10:00:00.000Z"),
      run("failed", "2026-03-01T11:00:00.000Z"),
    ];
    const summary = computeFlakeSummary(runs);
    expect(summary.score).toBe(1);
    expect(summary.flaky).toBe(false);
  });

  it("normalises the window and builds a summary from counts", () => {
    expect(normaliseFlakeWindow(undefined)).toBe(20);
    expect(normaliseFlakeWindow(0)).toBe(1);
    expect(normaliseFlakeWindow(4.9)).toBe(4);

    const summary = flakeSummaryFromCounts({ passed: 3, failed: 1, window: 10 });
    expect(summary).toEqual({
      score: 0.25,
      flaky: true,
      window: 10,
      sampleSize: 4,
      passed: 3,
      failed: 1,
    });
  });
});


