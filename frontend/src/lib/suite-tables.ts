import type {
  Suite,
  RunRef,
  SpecRef,
} from "./backend";
import { describeRunCounts, formatDuration } from "./suite";
import { flakeTone, formatFlakeScore } from "./dashboard";


export function formatDateTime(value: string | null | undefined): string {
  if (!value) {
    return "—";
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString();
}

export function isoDate(value: string | null | undefined): string {
  return value ? value.slice(0, 10) : "";
}

export type SuiteRow = {
  id: string;
  name: string;
  key: string;
  baseUrl: string;
  baseUrlLabel: string;
  hasBaseUrl: boolean;
  browser: string;
  specCount: number;
  specCountLabel: string;
  updatedAt: string;
  updatedAtLabel: string;
};

export function suiteRows(suites: readonly Suite[]): SuiteRow[] {
  return suites.map((suite) => {
    const baseUrl = suite.baseUrl ?? "";
    const environmentUrls = Object.values(suite.baseUrlByEnvironment ?? {})
      .map((url) => url.trim())
      .filter((url) => url !== "");
    const hasBaseUrl = Boolean(baseUrl) || environmentUrls.length > 0;
    const baseUrlLabel = baseUrl
      ? environmentUrls.length > 0
        ? `${baseUrl} (+${environmentUrls.length} environment${environmentUrls.length === 1 ? "" : "s"})`
        : baseUrl
      : environmentUrls.length > 0
        ? "Per environment"
        : "";

    return {
      id: suite.id,
      name: suite.name,
      key: suite.key,
      baseUrl,
      baseUrlLabel,
      hasBaseUrl,
      browser: suite.browser ?? "",
      specCount: suite.specCount,
      specCountLabel: `${suite.specCount}`,
      updatedAt: suite.updatedAt ?? "",
      updatedAtLabel: formatDateTime(suite.updatedAt),
    };
  });
}

export type SpecRow = {
  id: string;
  name: string;
  suiteId: string;
  suiteKey: string;
  suiteName: string;
  stage: string;
  status: string;
  hasRun: boolean;
  lastRunAt: string;
  lastRunAtLabel: string;
  flakeScore: number | null;
  flakeLabel: string;
  flakeTone: "ok" | "warn" | "bad" | "muted";
  flaky: boolean;
  quarantined: boolean;
  quarantineReason: string;
  updatedAt: string;
  updatedAtLabel: string;
};

export function specRows(
  specs: readonly SpecRef[],
  suites: readonly Suite[] = [],
): SpecRow[] {
  const nameByKey = new Map(suites.map((suite) => [suite.key, suite.name]));

  return specs.map((spec) => {
    const flake = spec.flakeScore ?? null;

    return {
      id: spec.id,
      name: spec.name,
      suiteId: spec.suiteId,
      suiteKey: spec.suiteKey,
      suiteName: nameByKey.get(spec.suiteKey) ?? spec.suiteKey,
      stage: spec.stage ?? "",
      status: spec.lastStatus ?? "",
      hasRun: Boolean(spec.lastStatus),
      lastRunAt: spec.lastRunAt ?? "",
      lastRunAtLabel: formatDateTime(spec.lastRunAt),
      flakeScore: flake,
      flakeLabel: formatFlakeScore(flake),
      flakeTone: flakeTone(flake),
      flaky: spec.flaky === true,
      quarantined: spec.quarantined === true,
      quarantineReason: spec.quarantineReason ?? "",
      updatedAt: spec.updatedAt ?? "",
      updatedAtLabel: formatDateTime(spec.updatedAt),
    };
  });
}

export type RunRow = {
  id: string;
  specId: string;
  specName: string;
  specLabel: string;
  suiteKey: string;
  stage: string;
  status: string;
  counts: string;
  totalTests: number;
  durationMs: number;
  duration: string;
  startedAt: string;
  startedAtLabel: string;
  startedOn: string;
  triggeredBy: string;
};

export function runRows(runs: readonly RunRef[]): RunRow[] {
  return runs.map((run) => {
    const specName = run.specName ?? "Deleted spec";

    return {
      id: run.id,
      specId: run.specId ?? "",
      specName,
      specLabel: run.suiteKey ? `${run.suiteKey}/${specName}` : specName,
      suiteKey: run.suiteKey ?? "",
      stage: run.stage ?? "",
      status: run.status,
      counts: describeRunCounts(run),
      totalTests: run.totalTests,
      durationMs: run.durationMs ?? 0,
      duration: formatDuration(run.durationMs),
      startedAt: run.createdAt ?? "",
      startedAtLabel: formatDateTime(run.createdAt),
      startedOn: isoDate(run.createdAt),
      triggeredBy: run.triggeredBy ?? "",
    };
  });
}

export type FilterChoice = { value: string; label: string };

export function distinctChoices(
  rows: readonly Record<string, unknown>[],
  field: string,
  labelFor?: (value: string, row: Record<string, unknown>) => string,
): FilterChoice[] {
  const seen = new Map<string, string>();

  for (const row of rows) {
    const raw = row[field];
    const value = raw === null || raw === undefined ? "" : String(raw);
    if (value === "" || seen.has(value)) {
      continue;
    }
    seen.set(value, labelFor ? labelFor(value, row) : value);
  }

  return [...seen.entries()]
    .map(([value, label]) => ({ value, label }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

export function suiteChoices(rows: readonly SpecRow[]): FilterChoice[] {
  return distinctChoices(rows, "suiteKey", (value, row) =>
    String(row.suiteName ?? value),
  );
}

export function runSpecChoices(rows: readonly RunRow[]): FilterChoice[] {
  return distinctChoices(rows, "specLabel");
}
