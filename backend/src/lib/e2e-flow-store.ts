import type { Database } from "../db/client";
import { jsonbParam, sanitizeJson, stripNullBytes } from "./sanitize";
import type { EnvByEnvironment } from "./env-layers";
import {
  getDefaultSecretService,
  maskStoredEnv,
  maskStoredEnvByEnvironment,
  type SecretService,
} from "./secret-env";
import {
  DEFAULT_STAGE,
  normaliseStage,
  expectationForStage,
  type Stage,
} from "./stage";
import {
  isE2eFlowRunStatus,
  isE2eFlowStepKind,
  isE2eFlowStepRunStatus,
  type E2eFlow,
  type E2eFlowInput,
  type E2eFlowRef,
  type E2eFlowRun,
  type E2eFlowRunRef,
  type E2eFlowRunStatus,
  type E2eFlowRunSummary,
  type E2eFlowRunStep,
  type E2eFlowStep,
  type E2eFlowStepInput,
  type E2eFlowStepKind,
  type E2eFlowStepRunStatus,
  emptyE2eFlowRunSummary,
} from "./e2e-flow-model";

export { isUniqueViolation } from "./suite-store";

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

function asCount(value: unknown): number {
  const number = Number(value ?? 0);
  return Number.isFinite(number) ? number : 0;
}

function asDelaySeconds(value: unknown): number {
  const number = Number(value ?? 0);
  return Number.isFinite(number) && number >= 0 ? Math.trunc(number) : 0;
}

function asRunStatus(value: unknown): E2eFlowRunStatus | null {
  return typeof value === "string" && isE2eFlowRunStatus(value) ? value : null;
}

function asStepRunStatus(value: unknown): E2eFlowStepRunStatus {
  return typeof value === "string" && isE2eFlowStepRunStatus(value)
    ? value
    : "errored";
}

function asStepKind(value: unknown): E2eFlowStepKind {
  return typeof value === "string" && isE2eFlowStepKind(value) ? value : "spec";
}

type FlowRow = {
  node_id: string;
  key: string;
  name: string;
  description: string | null;
  stage: string | null;
  env: unknown;
  env_by_environment: unknown;
  metadata: unknown;
  created_by: string | null;
  updated_by: string | null;
  created_at: Date | null;
  updated_at: Date | null;
  step_count: number | string | null;
  last_status: string | null;
  last_run_at: Date | null;
};

const FLOW_COLUMNS = (db: Database) => db`
  flow.node_id, flow.key, flow.name, flow.description, flow.stage,
  flow.env, flow.env_by_environment, flow.metadata,
  flow.created_by, flow.updated_by, flow.created_at, flow.updated_at,
  (
    SELECT count(*) FROM ${db("e2e_flow_steps")} AS step
    WHERE step.flow_id = flow.node_id
  ) AS step_count,
  last_run.status AS last_status,
  last_run.created_at AS last_run_at
`;

const FLOW_JOINS = (db: Database) => db`
  LEFT JOIN LATERAL (
    SELECT run.status, run.created_at
    FROM ${db("e2e_flow_runs")} AS run
    WHERE run.flow_id = flow.node_id
    ORDER BY run.created_at DESC
    LIMIT 1
  ) AS last_run ON true
`;

function toFlowRef(row: FlowRow): E2eFlowRef {
  return {
    id: row.node_id,
    key: row.key,
    name: row.name,
    description: row.description,
    stage: normaliseStage(row.stage),
    stepCount: asCount(row.step_count),
    lastStatus: asRunStatus(row.last_status),
    lastRunAt: iso(row.last_run_at),
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
}

export async function listE2eFlows(
  db: Database,
  filters: { search?: string | null } = {},
): Promise<E2eFlowRef[]> {
  const search = filters.search?.trim() || null;

  const rows = await db<FlowRow[]>`
    SELECT ${FLOW_COLUMNS(db)}
    FROM ${db("e2e_flows")} AS flow
    ${FLOW_JOINS(db)}
    WHERE true
      ${
        search
          ? db`AND (
              flow.key ILIKE ${"%" + search + "%"}
              OR flow.name ILIKE ${"%" + search + "%"}
              OR flow.description ILIKE ${"%" + search + "%"}
            )`
          : db``
      }
    ORDER BY lower(flow.name)
  `;

  return rows.map(toFlowRef);
}

export async function getE2eFlow(
  db: Database,
  flowId: string,
): Promise<E2eFlow | null> {
  const rows = await db<FlowRow[]>`
    SELECT ${FLOW_COLUMNS(db)}
    FROM ${db("e2e_flows")} AS flow
    ${FLOW_JOINS(db)}
    WHERE flow.node_id = ${flowId} OR lower(flow.key) = lower(${flowId})
    LIMIT 1
  `;

  const row = rows[0];
  if (!row) {
    return null;
  }

  return {
    ...toFlowRef(row),
    env: maskStoredEnv(row.env),
    envByEnvironment: maskStoredEnvByEnvironment(row.env_by_environment),
    metadata: asJson<Record<string, unknown>>(row.metadata, {}),
    steps: await listE2eFlowSteps(db, row.node_id),
    createdBy: row.created_by,
    updatedBy: row.updated_by,
  };
}

type StepRow = {
  node_id: string;
  flow_id: string;
  ordinal: number;
  kind: string;
  spec_id: string | null;
  suite_id: string | null;
  name_override: string | null;
  delay_seconds: number | string | null;
  metadata: unknown;
  created_at: Date | null;
  spec_name: string | null;
  suite_key: string | null;
  spec_path: string | null;
};

const STEP_COLUMNS = (db: Database) => db`
  step.node_id, step.flow_id, step.ordinal, step.kind,
  step.spec_id, spec.suite_id, step.name_override, step.delay_seconds,
  step.metadata, step.created_at,
  spec.name AS spec_name,
  suite.key AS suite_key,
  spec.path AS spec_path
`;

const STEP_JOINS = (db: Database) => db`
  LEFT JOIN ${db("specs")} AS spec ON spec.node_id = step.spec_id
  LEFT JOIN ${db("suites")} AS suite ON suite.node_id = spec.suite_id
`;

function toFlowStep(row: StepRow): E2eFlowStep {
  const kind = asStepKind(row.kind);
  const specName = row.spec_name;

  const target =
    row.spec_name === null
      ? null
      : `${row.suite_key ?? "?"} · ${row.spec_path ?? "?"}`;

  const hasReference = row.spec_id !== null;

  return {
    id: row.node_id,
    flowId: row.flow_id,
    ordinal: row.ordinal,
    kind,
    specId: row.spec_id,
    suiteId: row.suite_id,
    specName,
    target,
    nameOverride: row.name_override,
    delaySeconds: asDelaySeconds(row.delay_seconds),
    label: row.name_override ?? specName ?? `Step ${row.ordinal + 1}`,
    broken: !hasReference || specName === null,
    metadata: asJson<Record<string, unknown>>(row.metadata, {}),
    createdAt: iso(row.created_at),
  };
}

export async function listE2eFlowSteps(
  db: Database,
  flowId: string,
): Promise<E2eFlowStep[]> {
  const rows = await db<StepRow[]>`
    SELECT ${STEP_COLUMNS(db)}
    FROM ${db("e2e_flow_steps")} AS step
    ${STEP_JOINS(db)}
    WHERE step.flow_id = ${flowId}
    ORDER BY step.ordinal
  `;

  return rows.map(toFlowStep);
}

export async function createE2eFlow(
  db: Database,
  input: E2eFlowInput,
  actor: string | null,
  secrets: SecretService = getDefaultSecretService(),
): Promise<E2eFlow> {
  const id = `flow_${crypto.randomUUID()}`;

  await db.begin(async (tx) => {
    const env = await secrets.sealEnv(tx, "flow", id, input.env);
    const envByEnvironment = await secrets.sealEnvByEnvironment(
      tx,
      "flow",
      id,
      input.envByEnvironment ?? {},
    );
    await secrets.ensureKey(tx, "flow", id);
    await tx`
      INSERT INTO ${tx("e2e_flows")} (
        node_id, key, name, description, stage, env, env_by_environment, metadata,
        created_by, updated_by
      )
      VALUES (
        ${id},
        ${input.key},
        ${input.name},
        ${input.description},
        ${normaliseStage(input.stage ?? DEFAULT_STAGE)},
        ${jsonbParam(env)}::text::jsonb,
        ${jsonbParam(envByEnvironment)}::text::jsonb,
        ${jsonbParam(input.metadata)}::text::jsonb,
        ${actor},
        ${actor}
      )
    `;

    await insertSteps(tx, id, input.steps);
  });

  return (await getE2eFlow(db, id))!;
}

export async function replaceE2eFlow(
  db: Database,
  flowId: string,
  input: E2eFlowInput,
  actor: string | null,
  secrets: SecretService = getDefaultSecretService(),
): Promise<E2eFlow | null> {
  const updated = await db.begin(async (tx) => {
    const existing = await tx<{ env: unknown; env_by_environment: unknown }[]>`
      SELECT env, env_by_environment
      FROM ${tx("e2e_flows")}
      WHERE node_id = ${flowId}
      LIMIT 1
    `;
    if (existing.length === 0) {
      return false;
    }
    const env = await secrets.sealEnv(tx, "flow", flowId, input.env, {
      previous: existing[0]!.env,
    });
    const envByEnvironment = await secrets.sealEnvByEnvironment(
      tx,
      "flow",
      flowId,
      input.envByEnvironment ?? {},
      { previous: existing[0]!.env_by_environment },
    );
    const rows = await tx<{ node_id: string }[]>`
      UPDATE ${tx("e2e_flows")} SET
        key = ${input.key},
        name = ${input.name},
        description = ${input.description},
        stage = ${normaliseStage(input.stage ?? DEFAULT_STAGE)},
        env = ${jsonbParam(env)}::text::jsonb,
        env_by_environment = ${jsonbParam(envByEnvironment)}::text::jsonb,
        metadata = ${jsonbParam(input.metadata)}::text::jsonb,
        updated_by = ${actor},
        updated_at = now()
      WHERE node_id = ${flowId}
      RETURNING node_id
    `;

    if (rows.length === 0) {
      return false;
    }

    await tx`
      DELETE FROM ${tx("e2e_flow_steps")} WHERE flow_id = ${flowId}
    `;

    await insertSteps(tx, flowId, input.steps);
    return true;
  });

  return updated ? getE2eFlow(db, flowId) : null;
}

async function insertSteps(
  tx: Database,
  flowId: string,
  steps: readonly E2eFlowStepInput[],
): Promise<void> {
  for (const [ordinal, step] of steps.entries()) {
    await tx`
      INSERT INTO ${tx("e2e_flow_steps")} (
        node_id, flow_id, ordinal, kind, spec_id, name_override, delay_seconds, metadata
      )
      VALUES (
        ${`flowstep_${crypto.randomUUID()}`},
        ${flowId},
        ${ordinal},
        ${step.kind},
        ${step.specId},
        ${step.nameOverride},
        ${step.delaySeconds},
        ${jsonbParam(step.metadata)}::text::jsonb
      )
    `;
  }
}

export async function deleteE2eFlow(
  db: Database,
  flowId: string,
): Promise<boolean> {
  const rows = await db<{ node_id: string }[]>`
    DELETE FROM ${db("e2e_flows")}
    WHERE node_id = ${flowId}
    RETURNING node_id
  `;
  if (rows.length > 0) {
    await db`
      DELETE FROM ${db("secret_keys")}
      WHERE scope = 'flow' AND scope_id = ${flowId}
    `;
  }
  return rows.length > 0;
}

type RunRow = {
  node_id: string;
  flow_id: string | null;
  flow_key: string | null;
  flow_name: string | null;
  env: unknown;
  status: string;
  stage: string | null;
  environment: string | null;
  total_steps: number | string | null;
  passed_steps: number | string | null;
  failed_steps: number | string | null;
  skipped_steps: number | string | null;
  duration_ms: number | null;
  failed_step_name: string | null;
  error: string | null;
  metadata: unknown;
  triggered_by: string | null;
  started_at: Date | null;
  finished_at: Date | null;
  created_at: Date | null;
};

const RUN_COLUMNS = (db: Database) => db`
  run.node_id, run.flow_id, run.flow_key, run.flow_name, run.env, run.status,
  run.stage, run.environment, run.total_steps, run.passed_steps, run.failed_steps,
  run.skipped_steps,
  run.duration_ms, run.failed_step_name, run.error, run.metadata,
  run.triggered_by, run.started_at, run.finished_at, run.created_at
`;

function toRunRef(row: RunRow): E2eFlowRunRef {
  return {
    id: row.node_id,
    flowId: row.flow_id,
    flowKey: row.flow_key,
    flowName: row.flow_name,
    status: asRunStatus(row.status) ?? "errored",
    stage: normaliseStage(row.stage),
    environment: row.environment ?? "dev",
    expectation: expectationForStage(
      normaliseStage(row.stage),
      asRunStatus(row.status) ?? "errored",
    ),
    totalSteps: asCount(row.total_steps),
    passedSteps: asCount(row.passed_steps),
    failedSteps: asCount(row.failed_steps),
    skippedSteps: asCount(row.skipped_steps),
    durationMs: row.duration_ms ?? null,
    failedStepName: row.failed_step_name,
    error: row.error,
    triggeredBy: row.triggered_by,
    startedAt: iso(row.started_at),
    finishedAt: iso(row.finished_at),
    createdAt: iso(row.created_at),
  };
}

export type E2eFlowRunFilters = {
  flowId?: string | null;
  status?: string | null;
  limit?: number | null;
};

export async function listE2eFlowRuns(
  db: Database,
  filters: E2eFlowRunFilters = {},
): Promise<E2eFlowRunRef[]> {
  const flowId = filters.flowId?.trim() || null;
  const status = filters.status?.trim() || null;
  const limit = filters.limit && filters.limit > 0 ? Math.floor(filters.limit) : null;

  const rows = await db<RunRow[]>`
    SELECT ${RUN_COLUMNS(db)}
    FROM ${db("e2e_flow_runs")} AS run
    WHERE true
      ${flowId ? db`AND run.flow_id = ${flowId}` : db``}
      ${status ? db`AND run.status = ${status}` : db``}
    ORDER BY run.created_at DESC
    ${limit ? db`LIMIT ${limit}` : db``}
  `;

  return rows.map(toRunRef);
}

export async function getE2eFlowRun(
  db: Database,
  runId: string,
): Promise<E2eFlowRun | null> {
  const rows = await db<RunRow[]>`
    SELECT ${RUN_COLUMNS(db)}
    FROM ${db("e2e_flow_runs")} AS run
    WHERE run.node_id = ${runId}
  `;

  const row = rows[0];
  if (!row) {
    return null;
  }

  const steps = await db<{
    node_id: string;
    ordinal: number;
    kind: string;
    name: string;
    target: string | null;
    delay_seconds: number | string | null;
    status: string;
    duration_ms: number | null;
    error: string | null;
    suite_run_id: string | null;
  }[]>`
    SELECT
      node_id, ordinal, kind, name, target, delay_seconds, status, duration_ms, error,
      suite_run_id
    FROM ${db("e2e_flow_run_steps")}
    WHERE run_id = ${runId}
    ORDER BY ordinal
  `;

  return {
    ...toRunRef(row),
    env: maskStoredEnv(row.env),
    metadata: asJson<Record<string, unknown>>(row.metadata, {}),
    steps: steps.map(
      (step): E2eFlowRunStep => ({
        id: step.node_id,
        ordinal: step.ordinal,
        kind: asStepKind(step.kind),
        name: step.name,
        target: step.target,
        delaySeconds: asDelaySeconds(step.delay_seconds),
        status: asStepRunStatus(step.status),
        durationMs: step.duration_ms,
        error: step.error,
        suiteRunId: step.suite_run_id,
      }),
    ),
  };
}

export type E2eFlowRunTarget = {
  flowId: string;
  flowKey: string;
  flowName: string;
  flowEnv: Record<string, string>;
  flowEnvByEnvironment: EnvByEnvironment;
  flowStage: Stage;
  steps: readonly {
    stepId: string;
    ordinal: number;
    kind: E2eFlowStepKind;
    specId: string | null;
    label: string;
    target: string | null;
    delaySeconds: number;
  }[];
};

export async function getE2eFlowRunTarget(
  db: Database,
  flowId: string,
  secrets: SecretService = getDefaultSecretService(),
): Promise<E2eFlowRunTarget | null> {
  const flow = await getE2eFlow(db, flowId);
  if (!flow) {
    return null;
  }
  const rawRows = await db<{ env: unknown; env_by_environment: unknown }[]>`
    SELECT env, env_by_environment
    FROM ${db("e2e_flows")}
    WHERE node_id = ${flow.id}
    LIMIT 1
  `;
  const raw = rawRows[0];
  const flowEnv = await secrets.openEnv(db, "flow", flow.id, raw?.env);
  const flowEnvByEnvironment = await secrets.openEnvByEnvironment(
    db,
    "flow",
    flow.id,
    raw?.env_by_environment,
  );

  return {
    flowId: flow.id,
    flowKey: flow.key,
    flowName: flow.name,
    flowEnv,
    flowEnvByEnvironment,
    flowStage: flow.stage,
    steps: flow.steps.map((step) => ({
      stepId: step.id,
      ordinal: step.ordinal,
      kind: step.kind,
      specId: step.specId,
      label: step.label,
      target: step.broken ? null : step.target,
      delaySeconds: step.delaySeconds,
    })),
  };
}

export type E2eFlowRunStepInput = {
  ordinal: number;
  kind: E2eFlowStepKind;
  name: string;
  target: string | null;
  delaySeconds: number;
  status: E2eFlowStepRunStatus;
  durationMs: number | null;
  error: string | null;
  suiteRunId: string | null;
};

export type E2eFlowRunResult = {
  status: E2eFlowRunStatus;
  env: Record<string, string>;
  durationMs: number | null;
  failedStepName: string | null;
  error: string | null;
  metadata: Record<string, unknown>;
  steps: readonly E2eFlowRunStepInput[];
};

export async function recordE2eFlowRun(
  db: Database,
  input: {
    target: E2eFlowRunTarget;
    environment?: string | null;
    triggeredBy: string | null;
    startedAt: string;
    finishedAt: string;
    result: E2eFlowRunResult;
  },
  secrets: SecretService = getDefaultSecretService(),
): Promise<E2eFlowRun> {
  const { target, result } = input;
  const id = `flowrun_${crypto.randomUUID()}`;

  const passed = result.steps.filter((step) => step.status === "passed").length;
  const failed = result.steps.filter(
    (step) =>
      step.status === "failed" ||
      step.status === "errored" ||
      step.status === "unavailable" ||
      step.status === "cancelled",
  ).length;
  const skipped = result.steps.filter((step) => step.status === "skipped").length;

  const env = sanitizeJson(
    await secrets.sealEnv(db, "flow", target.flowId, result.env),
  );
  const metadata = sanitizeJson(result.metadata);
  const error = result.error === null ? null : stripNullBytes(result.error);
  const failedStepName =
    result.failedStepName === null ? null : stripNullBytes(result.failedStepName);

  await db.begin(async (tx) => {
    await tx`
      INSERT INTO ${tx("e2e_flow_runs")} (
        node_id, flow_id, flow_key, flow_name, env, status, stage, environment,
        total_steps, passed_steps, failed_steps, skipped_steps, duration_ms,
        failed_step_name, error, metadata, triggered_by, started_at, finished_at
      )
      VALUES (
        ${id},
        ${target.flowId},
        ${target.flowKey},
        ${target.flowName},
        ${jsonbParam(env)}::text::jsonb,
        ${result.status},
        ${normaliseStage(target.flowStage)},
        ${input.environment ?? "dev"},
        ${result.steps.length},
        ${passed},
        ${failed},
        ${skipped},
        ${result.durationMs},
        ${failedStepName},
        ${error},
        ${jsonbParam(metadata)}::text::jsonb,
        ${input.triggeredBy},
        ${input.startedAt}::timestamptz,
        ${input.finishedAt}::timestamptz
      )
    `;

    if (result.steps.length > 0) {
      const payload = sanitizeJson(
        result.steps.map((step) => ({
          node_id: `flowsteprun_${crypto.randomUUID()}`,
          ordinal: step.ordinal,
          kind: step.kind,
          name: step.name,
          target: step.target,
          delay_seconds: step.delaySeconds,
          status: step.status,
          duration_ms: step.durationMs,
          error: step.error,
          suite_run_id: step.suiteRunId,
        })),
      );

      await tx`
        INSERT INTO ${tx("e2e_flow_run_steps")} (
          node_id, run_id, ordinal, kind, name, target, delay_seconds, status,
          duration_ms, error, suite_run_id
        )
        SELECT
          entry->>'node_id',
          ${id},
          (entry->>'ordinal')::int,
          entry->>'kind',
          entry->>'name',
          entry->>'target',
          (entry->>'delay_seconds')::int,
          entry->>'status',
          NULLIF(entry->>'duration_ms', '')::int,
          entry->>'error',
          entry->>'suite_run_id'
        FROM jsonb_array_elements(${jsonbParam(payload)}::text::jsonb) AS entry
      `;
    }
  });

  return (await getE2eFlowRun(db, id))!;
}

export async function deleteE2eFlowRun(
  db: Database,
  runId: string,
): Promise<boolean> {
  const rows = await db<{ node_id: string }[]>`
    DELETE FROM ${db("e2e_flow_runs")} WHERE node_id = ${runId} RETURNING node_id
  `;
  return rows.length > 0;
}

export async function runSummariesForE2eFlows(
  db: Database,
  flowIds: readonly string[],
): Promise<Map<string, E2eFlowRunSummary>> {
  const ids = flowIds.filter(Boolean);
  if (ids.length === 0) {
    return new Map();
  }

  const rows = await db<{ flow_id: string; status: string; count: number | string }[]>`
    SELECT flow_id, status, count(*) AS count
    FROM ${db("e2e_flow_runs")}
    WHERE flow_id IN (SELECT jsonb_array_elements_text(${jsonbParam(ids)}::text::jsonb))
    GROUP BY flow_id, status
  `;

  const grouped = new Map<string, { status: E2eFlowRunStatus; count: number }[]>();
  for (const row of rows) {
    const status = asRunStatus(row.status);
    if (!status) continue;
    const list = grouped.get(row.flow_id) ?? [];
    list.push({ status, count: Number(row.count) });
    grouped.set(row.flow_id, list);
  }

  const summaries = new Map<string, E2eFlowRunSummary>();
  for (const id of ids) {
    const counts = grouped.get(id) ?? [];
    if (counts.length === 0) {
      summaries.set(id, emptyE2eFlowRunSummary());
      continue;
    }

    const summary = emptyE2eFlowRunSummary();
    for (const { status, count } of counts) {
      summary.total += count;
      if (status === "passed") summary.passed += count;
      else if (status === "failed") summary.failed += count;
      else if (status === "errored") summary.errored += count;
      else if (status === "cancelled") summary.cancelled += count;
      else summary.unavailable += count;
    }
    summaries.set(id, summary);
  }

  return summaries;
}

export class E2eFlowStore {
  constructor(
    private readonly db: Database,
    private readonly secrets: SecretService = getDefaultSecretService(),
  ) {}

  listFlows(filters: { search?: string | null } = {}) {
    return listE2eFlows(this.db, filters);
  }
  getFlow(flowId: string) {
    return getE2eFlow(this.db, flowId);
  }
  createFlow(input: E2eFlowInput, actor: string | null) {
    return createE2eFlow(this.db, input, actor, this.secrets);
  }
  replaceFlow(flowId: string, input: E2eFlowInput, actor: string | null) {
    return replaceE2eFlow(this.db, flowId, input, actor, this.secrets);
  }
  deleteFlow(flowId: string) {
    return deleteE2eFlow(this.db, flowId);
  }
  getRunTarget(flowId: string) {
    return getE2eFlowRunTarget(this.db, flowId, this.secrets);
  }

  listRuns(filters: E2eFlowRunFilters = {}) {
    return listE2eFlowRuns(this.db, filters);
  }
  getRun(runId: string) {
    return getE2eFlowRun(this.db, runId);
  }
  recordRun(input: Parameters<typeof recordE2eFlowRun>[1]) {
    return recordE2eFlowRun(this.db, input, this.secrets);
  }
  deleteRun(runId: string) {
    return deleteE2eFlowRun(this.db, runId);
  }
  runSummaries(flowIds: readonly string[]) {
    return runSummariesForE2eFlows(this.db, flowIds);
  }
}

export function createE2eFlowStore(
  db: Database,
  options: { secrets?: SecretService } = {},
): E2eFlowStore {
  return new E2eFlowStore(db, options.secrets ?? getDefaultSecretService());
}

export type E2eFlowStoreApi = Pick<
  E2eFlowStore,
  | "listFlows"
  | "getFlow"
  | "createFlow"
  | "replaceFlow"
  | "deleteFlow"
  | "getRunTarget"
  | "listRuns"
  | "getRun"
  | "recordRun"
  | "deleteRun"
  | "runSummaries"
>;
