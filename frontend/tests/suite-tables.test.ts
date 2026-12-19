import { describe, expect, it } from "bun:test";

import type { Suite, RunRef, SpecRef } from "../src/lib/backend";
import {
  distinctChoices,
  formatDateTime,
  isoDate,
  runRows,
  runSpecChoices,
  specRows,
  suiteChoices,
  suiteRows,
} from "../src/lib/suite-tables";


const suite = (overrides: Partial<Suite> = {}): Suite => ({
  id: "p1",
  key: "demo",
  name: "Demo",
  baseUrl: "https://demo.example.com",
  env: { url_demo: "https://demo.example.com" },
  browser: "chromium",
  specPattern: "e2e/**/*.spec.ts",
  description: null,
  metadata: {},
  specCount: 2,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-02-01T10:00:00.000Z",
  ...overrides,
});

const spec = (overrides: Partial<SpecRef> = {}): SpecRef => ({
  id: "s1",
  suiteId: "p1",
  suiteKey: "demo",
  path: "e2e/orders/reserve.spec.ts",
  name: "Reserve Stock",
  description: null,
  sizeBytes: 120,
  checksum: "abc",
  lastStatus: "passed",
  lastRunAt: "2026-03-01T08:30:00.000Z",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-03-01T08:30:00.000Z",
  ...overrides,
});

const run = (overrides: Partial<RunRef> = {}): RunRef => ({
  id: "r1",
  specId: "s1",
  specName: "Reserve Stock",
  specPath: "e2e/orders/reserve.spec.ts",
  suiteId: "p1",
  suiteKey: "demo",
  status: "failed",
  browser: "chromium",
  totalTests: 3,
  passedTests: 2,
  failedTests: 1,
  pendingTests: 0,
  durationMs: 1500,
  failedTestName: "reserves stock",
  triggeredBy: "dee",
  startedAt: "2026-03-01T08:30:00.000Z",
  finishedAt: "2026-03-01T08:30:01.500Z",
  createdAt: "2026-03-01T08:30:00.000Z",
  ...overrides,
});

describe("table formatting", () => {
  it("renders a missing timestamp as an em dash", () => {
    expect(formatDateTime(null)).toBe("—");
    expect(formatDateTime("")).toBe("—");
    expect(formatDateTime(undefined)).toBe("—");
  });

  it("renders an invalid timestamp as an em dash rather than 'Invalid Date'", () => {
    expect(formatDateTime("not-a-date")).toBe("—");
  });

  it("formats a real timestamp", () => {
    expect(formatDateTime("2026-03-01T08:30:00.000Z")).not.toBe("—");
  });

  it("keeps the date part of an ISO timestamp for the range filter", () => {
    expect(isoDate("2026-03-01T08:30:00.000Z")).toBe("2026-03-01");
    expect(isoDate(null)).toBe("");
  });
});

describe("suite rows", () => {
  it("suites a suite, keeping the key as the identity", () => {
    const [row] = suiteRows([suite()]);

    expect(row.id).toBe("p1");
    expect(row.key).toBe("demo");
    expect(row.hasBaseUrl).toBe(true);
    expect(row.specCountLabel).toBe("2");
  });

  it("marks a suite without a base URL instead of rendering an empty cell", () => {
    const [row] = suiteRows([suite({ baseUrl: null, browser: null, specCount: 1 })]);

    expect(row.hasBaseUrl).toBe(false);
    expect(row.baseUrl).toBe("");
    expect(row.baseUrlLabel).toBe("");
    expect(row.browser).toBe("");
  });

  it("counts per-environment base URLs and treats them as set", () => {
    const [row] = suiteRows([
      suite({
        baseUrl: null,
        baseUrlByEnvironment: {
          staging: "https://staging.example.com",
          prod: "https://example.com",
        },
      }),
    ]);

    expect(row.hasBaseUrl).toBe(true);
    expect(row.baseUrlLabel).toBe("Per environment");
  });

  it("labels a shared base URL with its environment overrides", () => {
    const [row] = suiteRows([
      suite({
        baseUrl: "https://dev.example.com",
        baseUrlByEnvironment: { staging: "https://staging.example.com" },
      }),
    ]);

    expect(row.baseUrlLabel).toBe(
      "https://dev.example.com (+1 environment)",
    );
  });
});

describe("spec rows", () => {
  it("resolves the suite's display name from the suite list", () => {
    const rows = specRows([spec()], [suite()]);

    expect(rows[0].suiteName).toBe("Demo");
    expect(rows[0].suiteKey).toBe("demo");
  });

  it("falls back to the key when the suite is missing from the list", () => {
    expect(specRows([spec()], [])[0].suiteName).toBe("demo");
  });

  it("reports a never-run spec with an empty status, not a fake one", () => {
    const [row] = specRows([spec({ lastStatus: null, lastRunAt: null })]);

    expect(row.hasRun).toBe(false);
    expect(row.status).toBe("");
    expect(row.lastRunAtLabel).toBe("—");
  });

  it("carries the stage onto the spec row", () => {
    expect(specRows([spec({ stage: "red" })])[0].stage).toBe("red");
    expect(specRows([spec()])[0].stage).toBe("");
  });
});

describe("run rows", () => {
  it("labels a run with its suite and spec", () => {
    const [row] = runRows([run()]);

    expect(row.specLabel).toBe("demo/Reserve Stock");
    expect(row.status).toBe("failed");
    expect(row.duration).toBe("1.5s");
    expect(row.startedOn).toBe("2026-03-01");
  });

  it("keeps the run readable when its spec was deleted", () => {
    const [row] = runRows([run({ specId: null, specName: null, suiteKey: null })]);

    expect(row.specName).toBe("Deleted spec");
    expect(row.specId).toBe("");
    expect(row.specLabel).toBe("Deleted spec");
  });

  it("does not report a negative duration when the run never finished", () => {
    expect(runRows([run({ durationMs: null })])[0].duration).toBe("—");
  });

  it("leaves the spec filter value on a deleted spec", () => {
    expect(runRows([run({ specName: null, suiteKey: "demo" })])[0].specLabel).toBe(
      "demo/Deleted spec",
    );
  });

  it("carries the stage onto the run row", () => {
    expect(runRows([run({ stage: "refactor" })])[0].stage).toBe("refactor");
  });
});

describe("filter choices", () => {
  it("de-duplicates and sorts by label", () => {
    const rows = [{ browser: "firefox" }, { browser: "chrome" }, { browser: "chrome" }];

    expect(distinctChoices(rows, "browser")).toEqual([
      { value: "chrome", label: "chrome" },
      { value: "firefox", label: "firefox" },
    ]);
  });

  it("skips blank values, because the 'All' row already means 'any'", () => {
    const rows = [{ browser: "" }, { browser: null }, { browser: "chrome" }];

    expect(distinctChoices(rows, "browser")).toEqual([
      { value: "chrome", label: "chrome" },
    ]);
  });

  it("uses the label resolver so a suite filter shows its name, not its key", () => {
    const rows = specRows([spec(), spec({ id: "s2", suiteKey: "storefront" })], [
      suite(),
      suite({ id: "p2", key: "storefront", name: "Storefront" }),
    ]);

    expect(suiteChoices(rows)).toEqual([
      { value: "demo", label: "Demo" },
      { value: "storefront", label: "Storefront" },
    ]);
  });

  it("offers one option per spec in the run filter", () => {
    const choices = runSpecChoices(runRows([run(), run({ id: "r2" })]));

    expect(choices).toEqual([{ value: "demo/Reserve Stock", label: "demo/Reserve Stock" }]);
  });
});
