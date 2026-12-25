import { describe, expect, it } from "bun:test";

import {
  activityByDay,
  buildDashboard,
  buildReviewQueue,
  countOutcomes,
  EMPTY_OUTCOME_COUNTS,
  formatPassRate,
  formatRelativeTime,
  medianDurationMs,
  nameList,
  outcomeOf,
  passRate,
  rateTone,
  type DashboardInput,
} from "../src/lib/dashboard";
import type {
  Suite,
  RunRef,
  SpecRef,
} from "../src/lib/backend";
import type { E2eFlowRef, E2eFlowRunRef } from "../src/lib/flow-api";
import type { Contract } from "../src/lib/contracts-api";
import type { TestCycle } from "../src/lib/test-cycle";


const NOW = new Date("2026-03-15T12:00:00.000Z");

function run(
  status: string,
  createdAt: string | null = "2026-03-15T10:00:00.000Z",
  durationMs: number | null = 1000,
) {
  return { status, createdAt, durationMs };
}

function specSuite(overrides: Partial<Suite> = {}): Suite {
  return {
    id: "p1",
    key: "my-suite",
    name: "My suite",
    baseUrl: "https://example.test",
    env: {},
    browser: "chromium",
    specPattern: "e2e/**/*.spec.ts",
    description: null,
    metadata: {},
    specCount: 1,
    createdAt: "2026-03-01T00:00:00.000Z",
    updatedAt: "2026-03-01T00:00:00.000Z",
    ...overrides,
  };
}

function specSpec(overrides: Partial<SpecRef> = {}): SpecRef {
  return {
    id: "s1",
    suiteId: "p1",
    suiteKey: "my-suite",
    path: "e2e/mySpec.spec.ts",
    name: "mySpec",
    description: null,
    sizeBytes: 100,
    checksum: "abc",
    lastStatus: null,
    lastRunAt: null,
    createdAt: "2026-03-01T00:00:00.000Z",
    updatedAt: "2026-03-01T00:00:00.000Z",
    ...overrides,
  };
}

function flow(overrides: Partial<E2eFlowRef> = {}): E2eFlowRef {
  return {
    id: "f1",
    key: "my-flow",
    name: "My flow",
    description: null,
    stepCount: 2,
    lastStatus: null,
    lastRunAt: null,
    createdAt: "2026-03-01T00:00:00.000Z",
    updatedAt: "2026-03-01T00:00:00.000Z",
    ...overrides,
  };
}

function cycle(overrides: Partial<TestCycle> = {}): TestCycle {
  return {
    id: "cycle_1",
    specId: "spec_1",
    specName: "Reserve stock",
    specPath: "e2e/ReserveStock.spec.ts",
    suiteKey: "demo",
    specVersion: 1,
    status: "red_expected",
    verdict: "pending",
    redRunId: null,
    greenRunId: null,
    refactorRunId: null,
    redRun: null,
    greenRun: null,
    refactorRun: null,
    signoffRunId: null,
    signedOff: false,
    createdBy: null,
    metadata: {},
    createdAt: "2026-03-01T00:00:00.000Z",
    completedAt: null,
    abandonedAt: null,
    definitionOfDone: { passed: false, checks: [] },
    ...overrides,
  };
}

function contract(overrides: Partial<Contract> = {}): Contract {
  return {
    id: "contract_1",
    kind: "api-schema",
    subject: "op:POST /checkout",
    digest: "a".repeat(64),
    artifact: {},
    status: "in_review",
    provenance: "authored",
    sourceRunId: null,
    supersedesId: null,
    approvedDigest: null,
    approvedAt: null,
    approvedBy: null,
    createdAt: null,
    createdBy: null,
    manifest: null,
    warnings: [],
    reviewUrl: "",
    mockupUrl: null,
    latestSignoff: null,
    previousRejection: null,
    usages: [],
    ...overrides,
  };
}

function baseInput(overrides: Partial<DashboardInput> = {}): DashboardInput {
  return {
    suites: [],
    specs: [],
    runs: [],
    flows: [],
    flowRuns: [],
    runnerConfigured: true,
    now: NOW,
    ...overrides,
  };
}

describe("outcome buckets", () => {
  it("maps a pass, a failure and a harness break apart", () => {
    expect(outcomeOf("passed")).toBe("passed");
    expect(outcomeOf("failed")).toBe("failed");
    expect(outcomeOf("errored")).toBe("errored");
  });

  it("treats an unexecuted run as not executed, never as a pass", () => {
    expect(outcomeOf("unavailable")).toBe("notExecuted");
    expect(outcomeOf("cancelled")).toBe("notExecuted");
    expect(outcomeOf("mystery")).toBe("notExecuted");
  });

  it("keeps queued and running in flight", () => {
    expect(outcomeOf("queued")).toBe("inFlight");
    expect(outcomeOf("running")).toBe("inFlight");
  });

  it("counts a mixed run set", () => {
    const counts = countOutcomes([
      run("passed"),
      run("passed"),
      run("failed"),
      run("errored"),
      run("unavailable"),
      run("running"),
    ]);

    expect(counts.total).toBe(6);
    expect(counts.passed).toBe(2);
    expect(counts.failed).toBe(1);
    expect(counts.errored).toBe(1);
    expect(counts.notExecuted).toBe(1);
    expect(counts.inFlight).toBe(1);
    expect(counts.decided).toBe(4);
  });

  it("counts an empty set as empty", () => {
    expect(countOutcomes([])).toEqual(EMPTY_OUTCOME_COUNTS);
  });
});

describe("pass rate", () => {
  it("is null before anything has a verdict", () => {
    expect(passRate(countOutcomes([]))).toBeNull();
    expect(passRate(countOutcomes([run("unavailable")]))).toBeNull();
    expect(formatPassRate(null)).toBe("—");
  });

  it("divides by decided runs, so unexecuted runs cannot lower it", () => {
    const counts = countOutcomes([run("passed"), run("unavailable"), run("unavailable")]);
    expect(passRate(counts)).toBe(1);
    expect(formatPassRate(passRate(counts))).toBe("100%");
  });

  it("rounds to whole percent", () => {
    expect(formatPassRate(2 / 3)).toBe("67%");
    expect(formatPassRate(0.995)).toBe("100%");
  });

  it("tones a rate in three blunt bands", () => {
    expect(rateTone(null)).toBe("muted");
    expect(rateTone(0.95)).toBe("ok");
    expect(rateTone(0.8)).toBe("warn");
    expect(rateTone(0.4)).toBe("bad");
  });
});

describe("median duration", () => {
  it("ignores runs that never finished", () => {
    expect(medianDurationMs([1000, null, undefined, 3000, 2000])).toBe(2000);
  });

  it("averages the middle pair for an even count", () => {
    expect(medianDurationMs([1000, 2000, 3000, 4000])).toBe(2500);
  });

  it("is null when nothing has a duration", () => {
    expect(medianDurationMs([])).toBeNull();
    expect(medianDurationMs([null, undefined])).toBeNull();
  });

  it("ignores negatives and non-finite values", () => {
    expect(medianDurationMs([-5, Number.NaN, 10])).toBe(10);
  });
});

describe("relative time", () => {
  it("reads short and past-tense", () => {
    const at = (seconds: number) =>
      formatRelativeTime(new Date(NOW.getTime() - seconds * 1000).toISOString(), NOW);

    expect(at(5)).toBe("just now");
    expect(at(120)).toBe("2m ago");
    expect(at(3 * 3600)).toBe("3h ago");
    expect(at(2 * 86400)).toBe("2d ago");
    expect(at(70 * 86400)).toBe("2mo ago");
  });

  it("answers an em dash for a missing or broken timestamp", () => {
    expect(formatRelativeTime(null, NOW)).toBe("—");
    expect(formatRelativeTime("not a date", NOW)).toBe("—");
  });
});

describe("activity by day", () => {
  it("returns one column per day, oldest first, including quiet days", () => {
    const days = activityByDay(
      [
        run("passed", "2026-03-15T09:00:00.000Z"),
        run("failed", "2026-03-13T09:00:00.000Z"),
      ],
      { days: 3, now: NOW },
    );

    expect(days.map((day) => day.iso)).toEqual([
      "2026-03-13",
      "2026-03-14",
      "2026-03-15",
    ]);
    expect(days.map((day) => day.label)).toEqual(["03/13", "03/14", "03/15"]);
    expect(days[0].counts.failed).toBe(1);
    expect(days[1].counts.total).toBe(0);
    expect(days[2].counts.passed).toBe(1);
  });

  it("drops runs outside the window", () => {
    const days = activityByDay([run("passed", "2026-01-01T00:00:00.000Z")], {
      days: 7,
      now: NOW,
    });
    expect(days).toHaveLength(7);
    expect(days.every((day) => day.counts.total === 0)).toBe(true);
  });
});

describe("name list", () => {
  it("joins up to three and counts the rest", () => {
    expect(nameList([])).toBe("");
    expect(nameList(["a"])).toBe("a");
    expect(nameList(["a", "b", "c"])).toBe("a, b, c");
    expect(nameList(["a", "b", "c", "d", "e"])).toBe("a, b, c +2 more");
  });
});

describe("buildDashboard", () => {
  it("sums the two surfaces into one picture", () => {
    const snapshot = buildDashboard(
      baseInput({
        suites: [specSuite()],
        specs: [specSpec({ lastStatus: "passed" })],
        runs: [run("passed") as RunRef],
        flows: [flow()],
        flowRuns: [
          run("unavailable", "2026-03-15T11:00:00.000Z") as E2eFlowRunRef,
        ],
      }),
    );

    expect(snapshot.totals.runs).toBe(2);
    expect(snapshot.totals.counts.passed).toBe(1);
    expect(snapshot.totals.counts.notExecuted).toBe(1);
    expect(snapshot.totals.counts.decided).toBe(1);
    expect(snapshot.totals.rate).toBe(1);
    expect(snapshot.totals.thisWeek).toBe(2);
    expect(snapshot.totals.flowSteps).toBe(2);
    expect(snapshot.lastRunAt).toBe("2026-03-15T11:00:00.000Z");
  });

  it("describes each surface's collections", () => {
    const snapshot = buildDashboard(
      baseInput({
        suites: [specSuite(), specSuite({ id: "p2", key: "other" })],
        specs: [specSpec()],
        flows: [flow(), flow({ id: "f2" })],
      }),
    );

    const [spec, flows] = snapshot.surfaces;
    expect(spec.collections).toBe("2 suites · 1 spec");
    expect(flows.collections).toBe("2 flows · 4 steps");
    expect(spec.id).toBe("suites");
  });

  it("counts specs that have never produced a verdict", () => {
    const snapshot = buildDashboard(
      baseInput({
        specs: [specSpec(), specSpec({ id: "s2" })],
        flows: [flow(), flow({ id: "f2", stepCount: 0 })],
      }),
    );

    expect(snapshot.totals.neverRun).toBe(3);
  });

  it("flags a missing runner first, as the reason nothing can execute", () => {
    const snapshot = buildDashboard(baseInput({ runnerConfigured: false }));
    expect(snapshot.attention[0].id).toBe("runner");
    expect(snapshot.attention[0].severity).toBe("critical");
    expect(snapshot.attention[0].detail).toContain("RUNNER_URL");
  });

  it("lists red specs, criticals first", () => {
    const snapshot = buildDashboard(
      baseInput({
        specs: [
          specSpec({ id: "s1", name: "alpha", lastStatus: "failed" }),
          specSpec({ id: "s2", name: "beta", lastStatus: "passed" }),
        ],
      }),
    );

    const ids = snapshot.attention.map((item) => item.id);
    expect(ids).toContain("specs-red");
    expect(ids.indexOf("specs-red")).toBe(0);

    const red = snapshot.attention.find((item) => item.id === "specs-red")!;
    expect(red.title).toBe("1 spec did not pass");
    expect(red.detail).toBe("alpha");
  });

  it("lists a red flow, because a flow is its own verdict", () => {
    const snapshot = buildDashboard(
      baseInput({
        flows: [flow({ name: "checkout", lastStatus: "failed" })],
      }),
    );

    const red = snapshot.attention.find((item) => item.id === "flows-red");
    expect(red?.title).toBe("1 flow did not pass");
    expect(red?.detail).toBe("checkout");
  });

  it("says nothing is wrong when nothing is wrong", () => {
    const snapshot = buildDashboard(
      baseInput({
        specs: [specSpec({ lastStatus: "passed" })],
        runs: [run("passed") as RunRef],
      }),
    );
    expect(snapshot.attention).toEqual([]);
  });

  it("has no rate and no last run on an empty portal", () => {
    const snapshot = buildDashboard(baseInput());
    expect(snapshot.totals.runs).toBe(0);
    expect(snapshot.totals.rate).toBeNull();
    expect(snapshot.totals.neverRun).toBe(0);
    expect(snapshot.lastRunAt).toBeNull();
    expect(snapshot.activity).toHaveLength(14);
  });
});

describe("buildReviewQueue", () => {
  it("groups waiting cycles by the action they need, in review order", () => {
    const queue = buildReviewQueue([
      cycle({ id: "a", status: "green_expected" }),
      cycle({ id: "b", status: "stale" }),
      cycle({ id: "c", status: "stale" }),
      cycle({ id: "d", status: "complete", signedOff: false }),
      cycle({ id: "e", status: "red_expected" }),
    ]);

    expect(queue.total).toBe(5);
    expect(queue.groups.map((group) => group.bucket)).toEqual([
      "sign_off",
      "stale",
      "implement_green",
      "write_red",
    ]);
    expect(queue.groups.map((group) => group.count)).toEqual([1, 2, 1, 1]);
    expect(queue.groups[0]?.label).toBe("Ready to sign-off");
    expect(queue.groups.every((group) => group.href === "/dashboard/review")).toBe(
      true,
    );
  });

  it("drops signed-off and abandoned cycles from the queue", () => {
    const queue = buildReviewQueue([
      cycle({ id: "a", status: "complete", signedOff: true }),
      cycle({ id: "b", status: "abandoned" }),
    ]);

    expect(queue.total).toBe(0);
    expect(queue.groups).toEqual([]);
  });

  it("is empty when there are no cycles", () => {
    expect(buildReviewQueue([])).toEqual({ total: 0, groups: [] });
  });

  it("counts contracts awaiting review before the cycle groups", () => {
    const queue = buildReviewQueue(
      [cycle({ id: "a", status: "complete", signedOff: false })],
      [
        contract({ id: "c1", status: "in_review" }),
        contract({ id: "c2", status: "in_review" }),
        contract({ id: "c3", status: "approved" }),
      ],
    );

    expect(queue.total).toBe(3);
    expect(queue.groups.map((group) => group.bucket)).toEqual([
      "contracts",
      "sign_off",
    ]);
    expect(queue.groups[0]).toEqual({
      bucket: "contracts",
      label: "Contracts awaiting review",
      count: 2,
      href: "/dashboard/review",
    });
  });

  it("omits the contracts group when none await review", () => {
    const queue = buildReviewQueue(
      [cycle({ id: "a", status: "green_expected" })],
      [contract({ id: "c1", status: "approved" })],
    );

    expect(queue.total).toBe(1);
    expect(queue.groups.map((group) => group.bucket)).toEqual(["implement_green"]);
  });

  it("feeds the dashboard snapshot", () => {
    const snapshot = buildDashboard(
      baseInput({
        testCycles: [
          cycle({ id: "a", status: "green_expected" }),
          cycle({ id: "b", status: "complete", signedOff: false }),
        ],
      }),
    );

    expect(snapshot.review.total).toBe(2);
    expect(snapshot.review.groups.map((group) => group.bucket)).toEqual([
      "sign_off",
      "implement_green",
    ]);
  });

  it("includes contracts awaiting review in the dashboard snapshot", () => {
    const snapshot = buildDashboard(
      baseInput({
        contracts: [contract({ id: "c1", status: "in_review" })],
        testCycles: [cycle({ id: "a", status: "green_expected" })],
      }),
    );

    expect(snapshot.review.total).toBe(2);
    expect(snapshot.review.groups.map((group) => group.bucket)).toEqual([
      "contracts",
      "implement_green",
    ]);
  });
});
