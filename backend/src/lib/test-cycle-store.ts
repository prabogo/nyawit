import type { Database } from "../db/client";
import { jsonbParam } from "./sanitize";
import { isRunStatus, type RunStatus } from "./suite-model";
import {
  buildDefinitionOfDone,
  normaliseTestCycleStatus,
  signoffRunIdForCycle,
  testCycleVerdict,
  type TestCycle,
  type TestCycleRunSummary,
  type TestCycleStatus,
} from "./test-cycle-model";

function asJson<T>(value: unknown, fallback: T): T {
  if (value === null || value === undefined) {
    return fallback;
  }
  if (typeof value === "string") {
    try {
      return JSON.parse(value) as T;
    } catch {
      return fallback;
    }
  }
  return value as T;
}

function iso(value: Date | string | null | undefined): string | null {
  if (value === null || value === undefined) {
    return null;
  }
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function asNumber(value: unknown): number | null {
  if (value === null || value === undefined) {
    return null;
  }
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function asRunStatus(value: unknown): RunStatus | null {
  return typeof value === "string" && isRunStatus(value) ? value : null;
}

type TestCycleRow = {
  node_id: string;
  spec_id: string;
  spec_version: number | null;
  status: string;
  red_run_id: string | null;
  green_run_id: string | null;
  refactor_run_id: string | null;
  created_by: string | null;
  metadata: unknown;
  created_at: Date | string | null;
  completed_at: Date | string | null;
  abandoned_at: Date | string | null;
  spec_name: string | null;
  spec_path: string | null;
  suite_key: string | null;
  red_status: string | null;
  red_spec_version: number | null;
  green_status: string | null;
  green_spec_version: number | null;
  refactor_status: string | null;
  refactor_spec_version: number | null;
  signed_off: boolean | null;
};

const CYCLE_COLUMNS = (db: Database) => db`
  cycle.node_id, cycle.spec_id, cycle.spec_version, cycle.status,
  cycle.red_run_id, cycle.green_run_id, cycle.refactor_run_id,
  cycle.created_by, cycle.metadata, cycle.created_at,
  cycle.completed_at, cycle.abandoned_at,
  spec.name AS spec_name, spec.path AS spec_path, suite.key AS suite_key,
  red_run.status AS red_status,
  red_run.spec_version AS red_spec_version,
  green_run.status AS green_status,
  green_run.spec_version AS green_spec_version,
  refactor_run.status AS refactor_status,
  refactor_run.spec_version AS refactor_spec_version,
  (
    SELECT COALESCE(
      (
        SELECT signoff.decision = 'approved'
        FROM ${db("run_signoffs")} AS signoff
        WHERE signoff.target_type = 'run'
          AND signoff.target_id = CASE
            WHEN refactor_run.status = 'passed' THEN cycle.refactor_run_id
            ELSE cycle.green_run_id
          END
        ORDER BY signoff.created_at DESC
        LIMIT 1
      ),
      false
    )
  ) AS signed_off
`;

const CYCLE_JOINS = (db: Database) => db`
  FROM ${db("test_cycles")} AS cycle
  JOIN ${db("specs")} AS spec ON spec.node_id = cycle.spec_id
  JOIN ${db("suites")} AS suite ON suite.node_id = spec.suite_id
  LEFT JOIN ${db("runs")} AS red_run ON red_run.node_id = cycle.red_run_id
  LEFT JOIN ${db("runs")} AS green_run ON green_run.node_id = cycle.green_run_id
  LEFT JOIN ${db("runs")} AS refactor_run ON refactor_run.node_id = cycle.refactor_run_id
`;

function toRunSummary(
  id: string | null,
  status: unknown,
  specVersion: number | null,
): TestCycleRunSummary | null {
  if (!id) {
    return null;
  }
  return {
    id,
    status: asRunStatus(status) ?? "errored",
    specVersion: asNumber(specVersion),
  };
}

function toTestCycle(row: TestCycleRow, requireRefactor: boolean): TestCycle {
  const redRun = toRunSummary(row.red_run_id, row.red_status, row.red_spec_version);
  const greenRun = toRunSummary(
    row.green_run_id,
    row.green_status,
    row.green_spec_version,
  );
  const refactorRun = toRunSummary(
    row.refactor_run_id,
    row.refactor_status,
    row.refactor_spec_version,
  );
  const status = normaliseTestCycleStatus(row.status);
  const specVersion = asNumber(row.spec_version);

  return {
    id: row.node_id,
    specId: row.spec_id,
    specName: row.spec_name,
    specPath: row.spec_path,
    suiteKey: row.suite_key,
    specVersion,
    status,
    verdict: testCycleVerdict({ status, redRun }),
    redRunId: row.red_run_id,
    greenRunId: row.green_run_id,
    refactorRunId: row.refactor_run_id,
    redRun,
    greenRun,
    refactorRun,
    signoffRunId: signoffRunIdForCycle({
      greenRunId: row.green_run_id,
      greenRun,
      refactorRunId: row.refactor_run_id,
      refactorRun,
    }),
    signedOff: Boolean(row.signed_off),
    createdBy: row.created_by,
    metadata: asJson<Record<string, unknown>>(row.metadata, {}),
    createdAt: iso(row.created_at),
    completedAt: iso(row.completed_at),
    abandonedAt: iso(row.abandoned_at),
    definitionOfDone: buildDefinitionOfDone({
      status,
      specVersion,
      redRun,
      greenRun,
      refactorRun,
      requireRefactor,
    }),
  };
}

export type TestCycleFilters = {
  specId?: string | null;
  status?: string | null;
  limit?: number | null;
};

export type TestCyclePatch = {
  status?: TestCycleStatus;
  specVersion?: number | null;
  redRunId?: string | null;
  greenRunId?: string | null;
  refactorRunId?: string | null;
  clearGreenRunId?: boolean;
  clearRefactorRunId?: boolean;
  completedAt?: string | null;
  abandonedAt?: string | null;
};

export type TestCycleStoreOptions = {
  requireRefactor?: boolean;
};

export class TestCycleStore {
  private readonly requireRefactor: boolean;

  constructor(
    private readonly db: Database,
    options: TestCycleStoreOptions = {},
  ) {
    this.requireRefactor = options.requireRefactor ?? false;
  }

  async create(input: {
    specId: string;
    specVersion: number | null;
    createdBy: string | null;
    metadata?: Record<string, unknown>;
  }): Promise<TestCycle | null> {
    const id = `cycle_${crypto.randomUUID()}`;

    const rows = await this.db<{ node_id: string }[]>`
      INSERT INTO ${this.db("test_cycles")} (
        node_id, spec_id, spec_version, status, created_by, metadata
      )
      SELECT
        ${id}, ${input.specId}, ${input.specVersion}, 'red_expected',
        ${input.createdBy}, ${jsonbParam(input.metadata ?? {})}::text::jsonb
      WHERE EXISTS (
        SELECT 1 FROM ${this.db("specs")} WHERE node_id = ${input.specId}
      )
      RETURNING node_id
    `;

    if (rows.length === 0) {
      return null;
    }

    return this.get(id);
  }

  async get(id: string): Promise<TestCycle | null> {
    const rows = await this.db<TestCycleRow[]>`
      SELECT ${CYCLE_COLUMNS(this.db)}
      ${CYCLE_JOINS(this.db)}
      WHERE cycle.node_id = ${id}
    `;
    const row = rows[0];
    return row ? toTestCycle(row, this.requireRefactor) : null;
  }

  async latestForSpec(specId: string): Promise<TestCycle | null> {
    const rows = await this.db<TestCycleRow[]>`
      SELECT ${CYCLE_COLUMNS(this.db)}
      ${CYCLE_JOINS(this.db)}
      WHERE cycle.spec_id = ${specId}
      ORDER BY cycle.created_at DESC
      LIMIT 1
    `;
    const row = rows[0];
    return row ? toTestCycle(row, this.requireRefactor) : null;
  }

  async currentForSpec(specId: string): Promise<TestCycle | null> {
    const rows = await this.db<TestCycleRow[]>`
      SELECT ${CYCLE_COLUMNS(this.db)}
      ${CYCLE_JOINS(this.db)}
      WHERE cycle.spec_id = ${specId}
        AND cycle.status IN (
          'red_expected', 'green_expected', 'refactor_expected', 'stale'
        )
      ORDER BY cycle.created_at DESC
      LIMIT 1
    `;
    const row = rows[0];
    return row ? toTestCycle(row, this.requireRefactor) : null;
  }

  async list(filters: TestCycleFilters = {}): Promise<TestCycle[]> {
    const specId = filters.specId?.trim() || null;
    const status = filters.status?.trim() || null;
    const limit =
      filters.limit && filters.limit > 0 ? Math.floor(filters.limit) : null;

    const rows = await this.db<TestCycleRow[]>`
      SELECT ${CYCLE_COLUMNS(this.db)}
      ${CYCLE_JOINS(this.db)}
      WHERE true
        ${specId ? this.db`AND cycle.spec_id = ${specId}` : this.db``}
        ${status ? this.db`AND cycle.status = ${status}` : this.db``}
      ORDER BY cycle.created_at DESC
      ${limit ? this.db`LIMIT ${limit}` : this.db``}
    `;

    return rows.map((row) => toTestCycle(row, this.requireRefactor));
  }

  async update(id: string, patch: TestCyclePatch): Promise<TestCycle | null> {
    if (Object.values(patch).every((value) => value === undefined)) {
      return this.get(id);
    }

    await this.db`
      UPDATE ${this.db("test_cycles")} SET
        status = COALESCE(${patch.status ?? null}, status),
        spec_version = COALESCE(${patch.specVersion ?? null}, spec_version),
        red_run_id = COALESCE(${patch.redRunId ?? null}, red_run_id),
        green_run_id = CASE
          WHEN ${patch.clearGreenRunId ?? false}
          THEN NULL
          ELSE COALESCE(${patch.greenRunId ?? null}, green_run_id)
        END,
        refactor_run_id = CASE
          WHEN ${patch.clearRefactorRunId ?? false}
          THEN NULL
          ELSE COALESCE(${patch.refactorRunId ?? null}, refactor_run_id)
        END,
        completed_at = COALESCE(${patch.completedAt ?? null}::timestamptz, completed_at),
        abandoned_at = COALESCE(${patch.abandonedAt ?? null}::timestamptz, abandoned_at)
      WHERE node_id = ${id}
    `;

    return this.get(id);
  }

  async attachRun(cycleId: string, runId: string): Promise<void> {
    await this.db`
      UPDATE ${this.db("runs")}
      SET cycle_id = ${cycleId}
      WHERE node_id = ${runId}
    `;
  }
}

export type TestCycleStoreApi = Pick<
  TestCycleStore,
  "create" | "get" | "latestForSpec" | "currentForSpec" | "list" | "update" | "attachRun"
>;

export function createTestCycleStore(
  db: Database,
  options: TestCycleStoreOptions = {},
): TestCycleStore {
  return new TestCycleStore(db, options);
}
