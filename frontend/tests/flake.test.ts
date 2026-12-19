import { describe, expect, it } from "bun:test";

import {
  buildFlakeHistory,
  buildSpecHistory,
  computeFlakeSummary,
  flakeScore,
  flakeStreak,
  flakeTone,
  formatFlakeScore,
  isSpecFlaky,
  summariseFlakeFailures,
} from "../src/lib/dashboard";
import type { RunRef, SpecRef, Suite } from "../src/lib/backend";
import { specRows } from "../src/lib/suite-tables";

function run(overrides: Partial<RunRef> = {}): RunRef {
  return {
    id: "r1",
    specId: "s1",
    specName: "Reserve Stock",
    specPath: "e2e/reserveStock.spec.ts",
    suiteId: "p1",
    suiteKey: "demo",
    status: "passed",
    browser: "chromium",
    totalTests: 2,
    passedTests: 2,
    failedTests: 0,
    pendingTests: 0,
    durationMs: 1000,
    failedTestName: null,
    triggeredBy: "tester",
    startedAt: "2026-03-01T10:00:00.000Z",
    finishedAt: "2026-03-01T10:00:01.000Z",
    createdAt: "2026-03-01T10:00:00.000Z",
    ...overrides,
  };
}

describe("spec flake score", () => {
  it("scores the last N decided runs", () => {
    const summary = computeFlakeSummary(
      [
        { status: "passed", createdAt: "2026-03-01T10:00:00.000Z" },
        { status: "failed", createdAt: "2026-03-01T11:00:00.000Z" },
        { status: "passed", createdAt: "2026-03-01T12:00:00.000Z" },
      ],
      { window: 2 },
    );

    expect(summary.sampleSize).toBe(2);
    expect(summary.failed).toBe(1);
    expect(summary.score).toBe(0.5);
    expect(summary.flaky).toBe(true);
  });

  it("ignores runs without a pass/fail verdict", () => {
    const runs = [
      { status: "errored", createdAt: "2026-03-01T10:00:00.000Z" },
      { status: "cancelled", createdAt: "2026-03-01T11:00:00.000Z" },
      { status: "passed", createdAt: "2026-03-01T12:00:00.000Z" },
    ];
    expect(flakeScore(runs)).toBe(0);
    expect(isSpecFlaky(runs)).toBe(false);
  });

  it("formats scores and assigns tones", () => {
    expect(formatFlakeScore(null)).toBe("—");
    expect(formatFlakeScore(0.25)).toBe("25%");
    expect(flakeTone(null)).toBe("muted");
    expect(flakeTone(0)).toBe("ok");
    expect(flakeTone(0.1)).toBe("warn");
    expect(flakeTone(0.5)).toBe("bad");
  });
});

describe("spec history", () => {
  it("orders the most recent runs oldest to newest", () => {
    const points = buildSpecHistory(
      [
        run({ id: "r3", status: "failed", failedTests: 1, createdAt: "2026-03-03T10:00:00.000Z" }),
        run({ id: "r2", status: "passed", createdAt: "2026-03-02T10:00:00.000Z" }),
        run({ id: "r1", status: "passed", createdAt: "2026-03-01T10:00:00.000Z" }),
      ],
      { limit: 2 },
    );

    expect(points.map((point) => point.id)).toEqual(["r2", "r3"]);
    expect(points.map((point) => point.outcome)).toEqual(["passed", "failed"]);
    expect(points[1]!.failedTestName).toBeNull();
  });
});

describe("flake history evidence", () => {
  it("matches the score window and ignores non-decided runs", () => {
    const points = buildFlakeHistory(
      [
        run({
          id: "r5",
          status: "failed",
          failedTests: 1,
          failedTestName: "Checkout fails",
          createdAt: "2026-03-05T10:00:00.000Z",
        }),
        run({ id: "r4", status: "errored", createdAt: "2026-03-04T10:00:00.000Z" }),
        run({ id: "r3", status: "passed", createdAt: "2026-03-03T10:00:00.000Z" }),
        run({
          id: "r2",
          status: "failed",
          failedTests: 1,
          failedTestName: "Reserve fails",
          createdAt: "2026-03-02T10:00:00.000Z",
        }),
        run({ id: "r1", status: "passed", createdAt: "2026-03-01T10:00:00.000Z" }),
      ],
      { window: 3 },
    );

    expect(points.map((point) => point.id)).toEqual(["r2", "r3", "r5"]);
    expect(points.map((point) => point.outcome)).toEqual([
      "failed",
      "passed",
      "failed",
    ]);
  });

  it("groups failures by test and links the latest failed run", () => {
    const points = buildFlakeHistory(
      [
        run({
          id: "r5",
          status: "failed",
          failedTests: 1,
          failedTestName: "Reserve fails",
          createdAt: "2026-03-05T10:00:00.000Z",
        }),
        run({
          id: "r4",
          status: "failed",
          failedTests: 1,
          failedTestName: "Checkout fails",
          createdAt: "2026-03-04T10:00:00.000Z",
        }),
        run({
          id: "r3",
          status: "failed",
          failedTests: 1,
          failedTestName: "Reserve fails",
          createdAt: "2026-03-03T10:00:00.000Z",
        }),
        run({ id: "r2", status: "passed", createdAt: "2026-03-02T10:00:00.000Z" }),
      ],
      { window: 20 },
    );

    expect(summariseFlakeFailures(points)).toEqual([
      {
        testName: "Reserve fails",
        failedRuns: 2,
        lastRunId: "r5",
        lastFailedAt: "2026-03-05T10:00:00.000Z",
      },
      {
        testName: "Checkout fails",
        failedRuns: 1,
        lastRunId: "r4",
        lastFailedAt: "2026-03-04T10:00:00.000Z",
      },
    ]);
  });

  it("finds the latest run streak", () => {
    const points = buildFlakeHistory(
      [
        run({ id: "r4", status: "failed", createdAt: "2026-03-04T10:00:00.000Z" }),
        run({ id: "r3", status: "failed", createdAt: "2026-03-03T10:00:00.000Z" }),
        run({ id: "r2", status: "passed", createdAt: "2026-03-02T10:00:00.000Z" }),
        run({ id: "r1", status: "passed", createdAt: "2026-03-01T10:00:00.000Z" }),
      ],
      { window: 20 },
    );

    expect(flakeStreak(points)).toEqual({ outcome: "failed", length: 2 });
    expect(flakeStreak([])).toBeNull();
  });

  it("handles failed runs without a recorded failed test name", () => {
    const points = buildFlakeHistory(
      [run({ id: "r1", status: "failed", failedTestName: null })],
      { window: 20 },
    );

    expect(summariseFlakeFailures(points)[0]).toMatchObject({
      testName: "Unknown test",
      failedRuns: 1,
    });
  });
});

describe("spec rows with flake and quarantine", () => {
  const suite: Suite = {
    id: "p1",
    key: "demo",
    name: "Demo",
    baseUrl: null,
    env: {},
    browser: null,
    specPattern: "e2e/**/*.spec.ts",
    description: null,
    metadata: {},
    specCount: 1,
    createdAt: null,
    updatedAt: null,
  };

  const spec = (overrides: Partial<SpecRef> = {}): SpecRef => ({
    id: "s1",
    suiteId: "p1",
    suiteKey: "demo",
    path: "e2e/reserve.spec.ts",
    name: "Reserve",
    description: null,
    sizeBytes: 10,
    checksum: "abc",
    lastStatus: "failed",
    lastRunAt: "2026-03-01T10:00:00.000Z",
    flakeScore: 0.25,
    flaky: true,
    quarantined: true,
    quarantineReason: "Known race",
    createdAt: null,
    updatedAt: null,
    ...overrides,
  });

  it("carries the flake score and quarantine tag", () => {
    const [row] = specRows([spec()], [suite]);
    expect(row.flakeLabel).toBe("25%");
    expect(row.flaky).toBe(true);
    expect(row.quarantined).toBe(true);
    expect(row.quarantineReason).toBe("Known race");
  });

  it("defaults missing flake data to an em dash and active", () => {
    const [row] = specRows([spec({ flakeScore: undefined, quarantined: undefined })]);
    expect(row.flakeLabel).toBe("—");
    expect(row.quarantined).toBe(false);
  });
});
