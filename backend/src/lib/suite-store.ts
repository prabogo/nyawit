import { createHash } from "node:crypto";

import type { Database } from "../db/client";
import { syncSpecAssets } from "./asset-store";
import {
  defaultObjectStoreConfig,
  putObject,
  readObject,
  removeObject,
  type ObjectStoreConfig,
} from "./object-store";
import { jsonbParam, sanitizeJson, stripNullBytes } from "./sanitize";
import {
  baseUrlForEnvironment,
  parseBaseUrlByEnvironment,
  type BaseUrlByEnvironment,
  type EnvByEnvironment,
} from "./env-layers";
import { redactConsoleMessages, redactEnv, redactHttpCalls } from "./redaction";
import {
  getDefaultSecretService,
  maskStoredEnv,
  maskStoredEnvByEnvironment,
  type SecretService,
} from "./secret-env";
import {
  buildEvidenceManifest,
  evidenceDigest,
  sha256Base64,
} from "./evidence";
import {
  RUN_SCREENSHOT_PHASES,
  asRunTestState,
  emptyRunSummary,
  isRunStatus,
  type CapturedScreenshot,
  type CapturedTrace,
  type HttpCall,
  type RunConsoleMessage,
  type RunTrace,
  type Suite,
  type SuiteInput,
  type Run,
  type RunRef,
  type RunScreenshot,
  type RunScreenshotPhase,
  type RunStatus,
  type RunSummary,
  type RunTest,
  type Spec,
  type SpecInput,
  type SpecRef,
  type SpecVersion,
  type RunTestState,
} from "./suite-model";
import {
  DEFAULT_STAGE,
  normaliseStage,
  expectationForStage,
  type Stage,
} from "./stage";
import {
  flakeSummaryFromCounts,
  normaliseFlakeWindow,
} from "./flake-model";
import { specSurfaceForMetadata } from "./contract-model";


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

function asStatus(value: unknown): RunStatus | null {
  return typeof value === "string" && isRunStatus(value) ? value : null;
}

function asCount(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function asScreenshotPhase(value: unknown): RunScreenshotPhase {
  return typeof value === "string" &&
    (RUN_SCREENSHOT_PHASES as readonly string[]).includes(value)
    ? (value as RunScreenshotPhase)
    : "step";
}

type ScreenshotRow = {
  node_id: string;
  run_test_id: string | null;
  ordinal: number;
  phase: string;
  command: string | null;
  title: string | null;
  title_path: unknown;
  content_type: string;
  width: number | null;
  height: number | null;
  byte_size: number;
  captured_at: Date | string | null;
  sha256?: string | null;
};

function toScreenshot(row: ScreenshotRow): RunScreenshot {
  return {
    id: row.node_id,
    phase: asScreenshotPhase(row.phase),
    command: row.command,
    title: row.title,
    titlePath: asJson<string[] | null>(row.title_path, null),
    ordinal: row.ordinal,
    contentType: row.content_type,
    width: row.width,
    height: row.height,
    byteSize: asCount(row.byte_size),
    sha256: row.sha256 ?? null,
    capturedAt: iso(row.captured_at),
  };
}

export function checksumOf(content: string): string {
  return createHash("sha256").update(content, "utf8").digest("hex");
}

function safeScreenshotSha(dataBase64: string): string | null {
  try {
    return sha256Base64(dataBase64);
  } catch {
    return null;
  }
}

export function isUniqueViolation(error: unknown): boolean {
  if (!error || typeof error !== "object") {
    return false;
  }
  const candidate = error as { errno?: string; code?: string; sqlState?: string };
  return [candidate.errno, candidate.code, candidate.sqlState].includes("23505");
}

type SuiteRow = {
  node_id: string;
  key: string;
  name: string;
  base_url: string | null;
  base_url_by_environment: unknown;
  env: unknown;
  env_by_environment: unknown;
  browser: string | null;
  spec_pattern: string;
  description: string | null;
  metadata: unknown;
  spec_count: number | string | null;
  created_at: Date | null;
  updated_at: Date | null;
};

const PROJECT_COLUMNS = (db: Database) => db`
  suite.node_id, suite.key, suite.name, suite.base_url,
  suite.base_url_by_environment,
  suite.env, suite.env_by_environment, suite.browser, suite.spec_pattern,
  suite.description, suite.metadata, suite.created_at, suite.updated_at,
  (
    SELECT count(*) FROM ${db("specs")} AS spec
    WHERE spec.suite_id = suite.node_id
  ) AS spec_count
`;

function toSuite(row: SuiteRow): Suite {
  return {
    id: row.node_id,
    key: row.key,
    name: row.name,
    baseUrl: row.base_url,
    baseUrlByEnvironment: parseBaseUrlByEnvironment(row.base_url_by_environment),
    env: maskStoredEnv(row.env),
    envByEnvironment: maskStoredEnvByEnvironment(row.env_by_environment),
    browser: row.browser,
    specPattern: row.spec_pattern,
    description: row.description,
    metadata: asJson<Record<string, unknown>>(row.metadata, {}),
    specCount: asCount(Number(row.spec_count ?? 0)),
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
}

export async function listSuites(
  db: Database,
  filters: { search?: string | null } = {},
): Promise<Suite[]> {
  const search = filters.search?.trim() || null;

  const rows = await db<SuiteRow[]>`
    SELECT ${PROJECT_COLUMNS(db)}
    FROM ${db("suites")} AS suite
    WHERE true
      ${
        search
          ? db`AND (
              suite.key ILIKE ${"%" + search + "%"}
              OR suite.name ILIKE ${"%" + search + "%"}
            )`
          : db``
      }
    ORDER BY lower(suite.name)
  `;

  return rows.map(toSuite);
}

export async function getSuite(
  db: Database,
  suiteId: string,
): Promise<Suite | null> {
  const rows = await db<SuiteRow[]>`
    SELECT ${PROJECT_COLUMNS(db)}
    FROM ${db("suites")} AS suite
    WHERE suite.node_id = ${suiteId} OR lower(suite.key) = lower(${suiteId})
    LIMIT 1
  `;

  const row = rows[0];
  return row ? toSuite(row) : null;
}

export async function createSuite(
  db: Database,
  input: SuiteInput,
  actor: string | null,
  secrets: SecretService = getDefaultSecretService(),
): Promise<Suite> {
  const id = `suite_${crypto.randomUUID()}`;

  await db.begin(async (tx) => {
    const env = await secrets.sealEnv(tx, "suite", id, input.env);
    const envByEnvironment = await secrets.sealEnvByEnvironment(
      tx,
      "suite",
      id,
      input.envByEnvironment ?? {},
    );
    await secrets.ensureKey(tx, "suite", id);
    await tx`
      INSERT INTO ${tx("suites")} (
        node_id, key, name, base_url, base_url_by_environment, env,
        env_by_environment, browser, spec_pattern, description, metadata,
        created_by, updated_by
      )
      VALUES (
        ${id},
        ${input.key},
        ${input.name},
        ${input.baseUrl},
        ${jsonbParam(input.baseUrlByEnvironment ?? {})}::text::jsonb,
        ${jsonbParam(env)}::text::jsonb,
        ${jsonbParam(envByEnvironment)}::text::jsonb,
        ${input.browser},
        ${input.specPattern},
        ${input.description},
        ${jsonbParam(input.metadata)}::text::jsonb,
        ${actor},
        ${actor}
      )
    `;
  });

  return (await getSuite(db, id))!;
}

export async function replaceSuite(
  db: Database,
  suiteId: string,
  input: SuiteInput,
  actor: string | null,
  secrets: SecretService = getDefaultSecretService(),
): Promise<Suite | null> {
  const existing = await db<{ env: unknown; env_by_environment: unknown }[]>`
    SELECT env, env_by_environment
    FROM ${db("suites")}
    WHERE node_id = ${suiteId}
    LIMIT 1
  `;
  if (existing.length === 0) {
    return null;
  }

  const env = await secrets.sealEnv(db, "suite", suiteId, input.env, {
    previous: existing[0]!.env,
  });
  const envByEnvironment = await secrets.sealEnvByEnvironment(
    db,
    "suite",
    suiteId,
    input.envByEnvironment ?? {},
    { previous: existing[0]!.env_by_environment },
  );

  const rows = await db<{ node_id: string }[]>`
    UPDATE ${db("suites")} SET
      key = ${input.key},
      name = ${input.name},
      base_url = ${input.baseUrl},
      base_url_by_environment = ${jsonbParam(input.baseUrlByEnvironment ?? {})}::text::jsonb,
      env = ${jsonbParam(env)}::text::jsonb,
      env_by_environment = ${jsonbParam(envByEnvironment)}::text::jsonb,
      browser = ${input.browser},
      spec_pattern = ${input.specPattern},
      description = ${input.description},
      metadata = ${jsonbParam(input.metadata)}::text::jsonb,
      updated_by = ${actor},
      updated_at = now()
    WHERE node_id = ${suiteId}
    RETURNING node_id
  `;

  return rows.length > 0 ? getSuite(db, suiteId) : null;
}

export async function deleteSuite(
  db: Database,
  suiteId: string,
): Promise<boolean> {
  const rows = await db<{ node_id: string }[]>`
    DELETE FROM ${db("suites")}
    WHERE node_id = ${suiteId}
    RETURNING node_id
  `;
  if (rows.length > 0) {
    await db`
      DELETE FROM ${db("secret_keys")}
      WHERE scope = 'suite' AND scope_id = ${suiteId}
    `;
  }
  return rows.length > 0;
}

type SpecRow = {
  node_id: string;
  suite_id: string;
  suite_key: string;
  path: string;
  name: string;
  description: string | null;
  stage: string | null;
  content: string;
  checksum: string;
  size_bytes: number;
  env: unknown;
  env_by_environment: unknown;
  metadata: unknown;
  created_by: string | null;
  updated_by: string | null;
  created_at: Date | null;
  updated_at: Date | null;
  last_status: string | null;
  last_run_at: Date | null;
  quarantined: boolean | null;
  quarantine_reason: string | null;
  quarantined_by: string | null;
  quarantined_at: Date | null;
  flake_passed: number | string | null;
  flake_failed: number | string | null;
};

const SPEC_COLUMNS = (db: Database) => db`
  spec.node_id, spec.suite_id, spec.path, spec.name, spec.description,
  spec.stage,
  spec.content, spec.checksum, spec.size_bytes, spec.env,
  spec.env_by_environment, spec.metadata,
  spec.created_by, spec.updated_by, spec.created_at, spec.updated_at,
  spec.quarantined, spec.quarantine_reason, spec.quarantined_by,
  spec.quarantined_at,
  suite.key AS suite_key,
  last_run.status AS last_status,
  last_run.created_at AS last_run_at,
  flake.flake_passed, flake.flake_failed
`;

const SPEC_JOINS = (db: Database, flakeWindow = 20) => db`
  JOIN ${db("suites")} AS suite ON suite.node_id = spec.suite_id
  LEFT JOIN LATERAL (
    SELECT run.status, run.created_at
    FROM ${db("runs")} AS run
    WHERE run.spec_id = spec.node_id
    ORDER BY run.created_at DESC
    LIMIT 1
  ) AS last_run ON true
  LEFT JOIN LATERAL (
    SELECT
      count(*) FILTER (WHERE recent.status = 'passed') AS flake_passed,
      count(*) FILTER (WHERE recent.status = 'failed') AS flake_failed
    FROM (
      SELECT run.status
      FROM ${db("runs")} AS run
      WHERE run.spec_id = spec.node_id
        AND run.status IN ('passed', 'failed')
      ORDER BY run.created_at DESC
      LIMIT ${flakeWindow}
    ) AS recent
  ) AS flake ON true
`;

function toSpecRef(row: SpecRow, flakeWindow?: number | null): SpecRef {
  const flake = flakeSummaryFromCounts({
    passed: asCount(Number(row.flake_passed ?? 0)),
    failed: asCount(Number(row.flake_failed ?? 0)),
    window: normaliseFlakeWindow(flakeWindow),
  });

  return {
    id: row.node_id,
    suiteId: row.suite_id,
    suiteKey: row.suite_key,
    path: row.path,
    name: row.name,
    description: row.description,
    stage: normaliseStage(row.stage),
    sizeBytes: asCount(row.size_bytes),
    checksum: row.checksum,
    lastStatus: asStatus(row.last_status),
    lastRunAt: iso(row.last_run_at),
    quarantined: row.quarantined === true,
    quarantineReason: row.quarantine_reason,
    quarantinedBy: row.quarantined_by,
    quarantinedAt: iso(row.quarantined_at),
    flakeScore: flake.score,
    flakeSampleSize: flake.sampleSize,
    flakePassed: flake.passed,
    flakeFailed: flake.failed,
    flakeWindow: flake.window,
    flaky: flake.flaky,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
}

export type SpecFilters = {
  suiteId?: string | null;
  search?: string | null;
  status?: string | null;
  flakeWindow?: number | null;
  quarantined?: boolean | null;
};

export async function listSpecs(
  db: Database,
  filters: SpecFilters = {},
): Promise<SpecRef[]> {
  const suiteId = filters.suiteId?.trim() || null;
  const search = filters.search?.trim() || null;
  const status = filters.status?.trim() || null;
  const flakeWindow = normaliseFlakeWindow(filters.flakeWindow);
  const quarantined =
    typeof filters.quarantined === "boolean" ? filters.quarantined : null;

  const rows = await db<SpecRow[]>`
    SELECT ${SPEC_COLUMNS(db)}
    FROM ${db("specs")} AS spec
    ${SPEC_JOINS(db, flakeWindow)}
    WHERE true
      ${suiteId ? db`AND spec.suite_id = ${suiteId}` : db``}
      ${search ? db`AND (spec.name ILIKE ${"%" + search + "%"} OR spec.path ILIKE ${"%" + search + "%"})` : db``}
      ${status ? db`AND last_run.status = ${status}` : db``}
      ${quarantined !== null ? db`AND spec.quarantined = ${quarantined}` : db``}
    ORDER BY lower(suite.key), lower(spec.name)
  `;

  return rows.map((row) => toSpecRef(row, flakeWindow));
}

export async function getSpec(
  db: Database,
  specId: string,
): Promise<Spec | null> {
  const rows = await db<SpecRow[]>`
    SELECT ${SPEC_COLUMNS(db)}
    FROM ${db("specs")} AS spec
    ${SPEC_JOINS(db)}
    WHERE spec.node_id = ${specId}
  `;

  const row = rows[0];
  if (!row) {
    return null;
  }

  const versions = await db<{
    node_id: string;
    version: number;
    checksum: string;
    size_bytes: number;
    created_by: string | null;
    created_at: Date | null;
  }[]>`
    SELECT node_id, version, checksum, size_bytes, created_by, created_at
    FROM ${db("spec_versions")}
    WHERE spec_id = ${specId}
    ORDER BY version DESC
  `;

  return {
    ...toSpecRef(row),
    content: row.content,
    env: maskStoredEnv(row.env),
    envByEnvironment: maskStoredEnvByEnvironment(row.env_by_environment),
    metadata: asJson<Record<string, unknown>>(row.metadata, {}),
    versions: versions.map(
      (entry): SpecVersion => ({
        id: entry.node_id,
        version: entry.version,
        checksum: entry.checksum,
        sizeBytes: asCount(entry.size_bytes),
        createdBy: entry.created_by,
        createdAt: iso(entry.created_at),
      }),
    ),
    createdBy: row.created_by,
    updatedBy: row.updated_by,
  };
}

export async function getSpecVersion(
  db: Database,
  specId: string,
  version: number,
): Promise<(SpecVersion & { content: string }) | null> {
  const rows = await db<{
    node_id: string;
    version: number;
    content: string;
    checksum: string;
    size_bytes: number;
    created_by: string | null;
    created_at: Date | null;
  }[]>`
    SELECT node_id, version, content, checksum, size_bytes, created_by, created_at
    FROM ${db("spec_versions")}
    WHERE spec_id = ${specId} AND version = ${version}
  `;

  const row = rows[0];
  return row
    ? {
        id: row.node_id,
        version: row.version,
        content: row.content,
        checksum: row.checksum,
        sizeBytes: asCount(row.size_bytes),
        createdBy: row.created_by,
        createdAt: iso(row.created_at),
      }
    : null;
}

export async function createSpec(
  db: Database,
  input: SpecInput,
  actor: string | null,
  secrets: SecretService = getDefaultSecretService(),
): Promise<Spec> {
  const id = `cyspec_${crypto.randomUUID()}`;
  const checksum = checksumOf(input.content);
  const size = Buffer.byteLength(input.content, "utf8");

  await db.begin(async (tx) => {
    const env = await secrets.sealEnv(tx, "suite", input.suiteId, input.env);
    const envByEnvironment = await secrets.sealEnvByEnvironment(
      tx,
      "suite",
      input.suiteId,
      input.envByEnvironment ?? {},
    );
    await tx`
      INSERT INTO ${tx("specs")} (
        node_id, suite_id, path, name, description, stage, content,
        checksum, size_bytes, env, env_by_environment, metadata, created_by, updated_by
      )
      VALUES (
        ${id},
        ${input.suiteId},
        ${input.path},
        ${input.name},
        ${input.description},
        ${normaliseStage(input.stage ?? DEFAULT_STAGE)},
        ${input.content},
        ${checksum},
        ${size},
        ${jsonbParam(env)}::text::jsonb,
        ${jsonbParam(envByEnvironment)}::text::jsonb,
        ${jsonbParam(input.metadata)}::text::jsonb,
        ${actor},
        ${actor}
      )
    `;

    await tx`
      INSERT INTO ${tx("spec_versions")} (
        node_id, spec_id, version, content, checksum, size_bytes, created_by
      )
      VALUES (
        ${`cyspecver_${crypto.randomUUID()}`},
        ${id},
        1,
        ${input.content},
        ${checksum},
        ${size},
        ${actor}
      )
    `;
  });

  return (await getSpec(db, id))!;
}

export async function replaceSpec(
  db: Database,
  specId: string,
  input: SpecInput,
  actor: string | null,
  secrets: SecretService = getDefaultSecretService(),
): Promise<Spec | null> {
  const checksum = checksumOf(input.content);
  const size = Buffer.byteLength(input.content, "utf8");

  const existing = await db<{
    node_id: string;
    suite_id: string;
    checksum: string;
    env: unknown;
    env_by_environment: unknown;
  }[]>`
    SELECT node_id, suite_id, checksum, env, env_by_environment
    FROM ${db("specs")} WHERE node_id = ${specId}
  `;

  if (existing.length === 0) {
    return null;
  }

  const changed = existing[0]!.checksum !== checksum;
  const env = await secrets.sealEnv(db, "suite", input.suiteId, input.env, {
    previous: existing[0]!.env,
    previousScopeId: existing[0]!.suite_id,
  });
  const envByEnvironment = await secrets.sealEnvByEnvironment(
    db,
    "suite",
    input.suiteId,
    input.envByEnvironment ?? {},
    {
      previous: existing[0]!.env_by_environment,
      previousScopeId: existing[0]!.suite_id,
    },
  );

  await db.begin(async (tx) => {
    await tx`
      UPDATE ${tx("specs")} SET
        suite_id = ${input.suiteId},
        path = ${input.path},
        name = ${input.name},
        description = ${input.description},
        stage = ${normaliseStage(input.stage ?? DEFAULT_STAGE)},
        content = ${input.content},
        checksum = ${checksum},
        size_bytes = ${size},
        env = ${jsonbParam(env)}::text::jsonb,
        env_by_environment = ${jsonbParam(envByEnvironment)}::text::jsonb,
        metadata = ${jsonbParam(input.metadata)}::text::jsonb,
        updated_by = ${actor},
        updated_at = now()
      WHERE node_id = ${specId}
    `;

    if (changed) {
      await tx`
        INSERT INTO ${tx("spec_versions")} (
          node_id, spec_id, version, content, checksum, size_bytes, created_by
        )
        SELECT
          ${`cyspecver_${crypto.randomUUID()}`},
          ${specId},
          COALESCE(max(version), 0) + 1,
          ${input.content},
          ${checksum},
          ${size},
          ${actor}
        FROM ${tx("spec_versions")}
        WHERE spec_id = ${specId}
      `;
    }
  });

  return getSpec(db, specId);
}

export async function setSpecStage(
  db: Database,
  specId: string,
  stage: Stage,
  actor: string | null,
): Promise<boolean> {
  const rows = await db<{ node_id: string }[]>`
    UPDATE ${db("specs")}
    SET stage = ${normaliseStage(stage)}, updated_by = ${actor}, updated_at = now()
    WHERE node_id = ${specId}
    RETURNING node_id
  `;
  return rows.length > 0;
}

export async function setSpecQuarantine(
  db: Database,
  specId: string,
  input: { quarantined: boolean; reason?: string | null },
  actor: string | null,
): Promise<boolean> {
  const reason = input.reason?.trim() || null;
  const rows = await db<{ node_id: string }[]>`
    UPDATE ${db("specs")}
    SET quarantined = ${input.quarantined},
        quarantine_reason = ${input.quarantined ? reason : null},
        quarantined_by = ${input.quarantined ? actor : null},
        quarantined_at = ${input.quarantined ? new Date().toISOString() : null}::timestamptz,
        updated_by = ${actor},
        updated_at = now()
    WHERE node_id = ${specId}
    RETURNING node_id
  `;
  return rows.length > 0;
}

type TraceRow = {
  node_id: string;
  run_test_id: string | null;
  ordinal: number;
  title: string | null;
  title_path: unknown;
  file_name: string;
  content_type: string;
  byte_size: number;
  captured_at: Date | string | null;
  sha256?: string | null;
};

function toTrace(row: TraceRow): RunTrace {
  return {
    id: row.node_id,
    title: row.title,
    titlePath: asJson<string[] | null>(row.title_path, null),
    ordinal: row.ordinal,
    fileName: row.file_name,
    contentType: row.content_type,
    byteSize: asCount(row.byte_size),
    sha256: row.sha256 ?? null,
    capturedAt: iso(row.captured_at),
  };
}

export async function deleteSpec(db: Database, specId: string): Promise<boolean> {
  const rows = await db<{ node_id: string }[]>`
    DELETE FROM ${db("specs")} WHERE node_id = ${specId} RETURNING node_id
  `;
  return rows.length > 0;
}

type RunRow = {
  node_id: string;
  spec_id: string | null;
  suite_id: string | null;
  spec_name: string | null;
  spec_path: string | null;
  suite_key: string | null;
  base_url: string | null;
  status: string;
  stage: string | null;
  environment: string | null;
  triggered_by: string | null;
  browser: string | null;
  env: unknown;
  exit_code: number | null;
  duration_ms: number | null;
  total_tests: number;
  passed_tests: number;
  failed_tests: number;
  pending_tests: number;
  failed_test_name: string | null;
  error: string | null;
  output: string | null;
  metadata: unknown;
  started_at: Date | null;
  finished_at: Date | null;
  created_at: Date | null;
  spec_version: number | null;
  cycle_id: string | null;
  playwright_version: string | null;
  evidence_digest: string | null;
  evidence_signature: string | null;
  evidence_key_id: string | null;
  evidence_frozen_at: Date | null;
};

const RUN_COLUMNS = (db: Database) => db`
  run.node_id, run.spec_id, run.suite_id, run.spec_name, run.spec_path,
  run.suite_key, run.base_url, run.status, run.stage, run.environment, run.triggered_by,
  run.browser, run.env, run.exit_code, run.duration_ms, run.total_tests, run.passed_tests,
  run.failed_tests, run.pending_tests, run.failed_test_name, run.error,
  run.output, run.metadata, run.started_at, run.finished_at, run.created_at,
  run.spec_version, run.playwright_version, run.evidence_digest,
  run.evidence_signature, run.evidence_key_id, run.evidence_frozen_at, run.cycle_id
`;

function toRunRef(row: RunRow): RunRef {
  return {
    id: row.node_id,
    specId: row.spec_id,
    specName: row.spec_name,
    specPath: row.spec_path,
    suiteId: row.suite_id,
    suiteKey: row.suite_key,
    status: asStatus(row.status) ?? "errored",
    stage: normaliseStage(row.stage),
    environment: row.environment ?? "dev",
    expectation: expectationForStage(
      normaliseStage(row.stage),
      asStatus(row.status) ?? "errored",
    ),
    browser: row.browser,
    totalTests: asCount(row.total_tests),
    passedTests: asCount(row.passed_tests),
    failedTests: asCount(row.failed_tests),
    pendingTests: asCount(row.pending_tests),
    durationMs: row.duration_ms ?? null,
    failedTestName: row.failed_test_name,
    triggeredBy: row.triggered_by,
    startedAt: iso(row.started_at),
    finishedAt: iso(row.finished_at),
    createdAt: iso(row.created_at),
    specVersion: row.spec_version ?? null,
    cycleId: row.cycle_id ?? null,
    playwrightVersion: row.playwright_version ?? null,
    evidenceDigest: row.evidence_digest ?? null,
    evidenceSignature: row.evidence_signature ?? null,
    evidenceKeyId: row.evidence_key_id ?? null,
    evidenceFrozenAt: iso(row.evidence_frozen_at),
  };
}

export type RunFilters = {
  specId?: string | null;
  suiteId?: string | null;
  status?: string | null;
  limit?: number | null;
};

export async function listRuns(
  db: Database,
  filters: RunFilters = {},
): Promise<RunRef[]> {
  const specId = filters.specId?.trim() || null;
  const suiteId = filters.suiteId?.trim() || null;
  const status = filters.status?.trim() || null;
  const limit = filters.limit && filters.limit > 0 ? Math.floor(filters.limit) : null;

  const rows = await db<RunRow[]>`
    SELECT ${RUN_COLUMNS(db)}
    FROM ${db("runs")} AS run
    WHERE true
      ${specId ? db`AND run.spec_id = ${specId}` : db``}
      ${suiteId ? db`AND run.suite_id = ${suiteId}` : db``}
      ${status ? db`AND run.status = ${status}` : db``}
    ORDER BY run.created_at DESC
    ${limit ? db`LIMIT ${limit}` : db``}
  `;

  return rows.map(toRunRef);
}

export async function getRun(
  db: Database,
  runId: string,
): Promise<Run | null> {
  const rows = await db<RunRow[]>`
    SELECT ${RUN_COLUMNS(db)}
    FROM ${db("runs")} AS run
    WHERE run.node_id = ${runId}
  `;

  const row = rows[0];
  if (!row) {
    return null;
  }

  const tests = await db<{
    node_id: string;
    ordinal: number;
    title: string;
    full_title: string | null;
    state: string;
    duration_ms: number | null;
    error_message: string | null;
    error_stack: string | null;
    requests: unknown;
    console: unknown;
  }[]>`
    SELECT
      node_id, ordinal, title, full_title, state, duration_ms,
      error_message, error_stack, requests, console
    FROM ${db("run_tests")}
    WHERE run_id = ${runId}
    ORDER BY ordinal
  `;

  const screenshots = await db<ScreenshotRow[]>`
    SELECT
      node_id, run_test_id, ordinal, phase, command, title, title_path,
      content_type, width, height, byte_size, captured_at, sha256
    FROM ${db("run_screenshots")}
    WHERE run_id = ${runId}
    ORDER BY ordinal
  `;

  const traces = await db<TraceRow[]>`
    SELECT
      node_id, run_test_id, ordinal, title, title_path, file_name,
      content_type, byte_size, captured_at, sha256
    FROM ${db("run_traces")}
    WHERE run_id = ${runId}
    ORDER BY ordinal
  `;

  const shotsByTest = new Map<string, RunScreenshot[]>();
  for (const shot of screenshots) {
    if (!shot.run_test_id) {
      continue;
    }
    const list = shotsByTest.get(shot.run_test_id) ?? [];
    list.push(toScreenshot(shot));
    shotsByTest.set(shot.run_test_id, list);
  }

  const tracesByTest = new Map<string, RunTrace[]>();
  for (const trace of traces) {
    if (!trace.run_test_id) {
      continue;
    }
    const list = tracesByTest.get(trace.run_test_id) ?? [];
    list.push(toTrace(trace));
    tracesByTest.set(trace.run_test_id, list);
  }

  return {
    ...toRunRef(row),
    baseUrl: row.base_url,
    env: maskStoredEnv(row.env),
    exitCode: row.exit_code,
    error: row.error,
    output: row.output,
    metadata: asJson<Record<string, unknown>>(row.metadata, {}),
    screenshots: screenshots.map(toScreenshot),
    traces: traces.map(toTrace),
    tests: tests.map(
      (test): RunTest => ({
        id: test.node_id,
        ordinal: test.ordinal,
        title: test.title,
        fullTitle: test.full_title,
        state: asRunTestState(test.state),
        durationMs: test.duration_ms,
        errorMessage: test.error_message,
        errorStack: test.error_stack,
        requests: asJson<HttpCall[]>(test.requests, []),
        console: asJson<RunConsoleMessage[]>(test.console, []),
        screenshots: shotsByTest.get(test.node_id) ?? [],
        traces: tracesByTest.get(test.node_id) ?? [],
      }),
    ),
  };
}

export async function getRunScreenshot(
  db: Database,
  runId: string,
  screenshotId: string,
  config: ObjectStoreConfig = defaultObjectStoreConfig(),
): Promise<{ contentType: string; dataBase64: string } | null> {
  const rows = await db<{
    content_type: string;
    data: string | null;
    storage_path: string | null;
  }[]>`
    SELECT content_type, data, storage_path
    FROM ${db("run_screenshots")}
    WHERE run_id = ${runId} AND node_id = ${screenshotId}
  `;

  const row = rows[0];
  if (!row) {
    return null;
  }
  const stored = await readObject(config, row.storage_path);
  const data = stored ?? (row.data ? Buffer.from(row.data, "base64") : null);
  if (!data) {
    return null;
  }
  return { contentType: row.content_type, dataBase64: data.toString("base64") };
}

export async function getRunTrace(
  db: Database,
  runId: string,
  traceId: string,
): Promise<{ contentType: string; dataBase64: string; fileName: string } | null> {
  const rows = await db<{
    content_type: string;
    data: string;
    file_name: string;
  }[]>`
    SELECT content_type, data, file_name
    FROM ${db("run_traces")}
    WHERE run_id = ${runId} AND node_id = ${traceId}
  `;

  const row = rows[0];
  return row
    ? {
        contentType: row.content_type,
        dataBase64: row.data,
        fileName: row.file_name,
      }
    : null;
}

export type RunTarget = {
  specId: string;
  specName: string;
  specPath: string;
  specContent: string;
  specMetadata?: Record<string, unknown>;
  specEnv: Record<string, string>;
  specEnvByEnvironment: EnvByEnvironment;
  specVersion: number | null;
  specStage: Stage;
  suiteId: string;
  suiteKey: string;
  suiteBaseUrl: string | null;
  suiteBaseUrlByEnvironment: BaseUrlByEnvironment;
  suiteBrowser: string | null;
  suiteEnv: Record<string, string>;
  suiteEnvByEnvironment: EnvByEnvironment;
  assetIds: string[];
};

export async function getRunTarget(
  db: Database,
  specId: string,
  secrets: SecretService = getDefaultSecretService(),
): Promise<RunTarget | null> {
  const rows = await db<{
    spec_id: string;
    spec_name: string;
    spec_path: string;
    spec_content: string;
    spec_metadata: unknown;
    spec_env: unknown;
    spec_env_by_environment: unknown;
    spec_version: number | null;
    spec_stage: string | null;
    asset_ids: unknown;
    suite_id: string;
    suite_key: string;
    suite_base_url: string | null;
    suite_base_url_by_environment: unknown;
    suite_browser: string | null;
    suite_env: unknown;
    suite_env_by_environment: unknown;
  }[]>`
    SELECT
      spec.node_id AS spec_id,
      spec.name AS spec_name,
      spec.path AS spec_path,
      spec.content AS spec_content,
      spec.metadata AS spec_metadata,
      spec.env AS spec_env,
      spec.env_by_environment AS spec_env_by_environment,
      spec.stage AS spec_stage,
      COALESCE(
        (SELECT MAX(version) FROM ${db("spec_versions")} AS v
         WHERE v.spec_id = spec.node_id),
        0
      ) AS spec_version,
      COALESCE(
        (SELECT jsonb_agg(link.asset_id)
         FROM ${db("spec_assets")} AS link
         WHERE link.spec_id = spec.node_id),
        '[]'::jsonb
      ) AS asset_ids,
      suite.node_id AS suite_id,
      suite.key AS suite_key,
      suite.base_url AS suite_base_url,
      suite.base_url_by_environment AS suite_base_url_by_environment,
      suite.browser AS suite_browser,
      suite.env AS suite_env,
      suite.env_by_environment AS suite_env_by_environment
    FROM ${db("specs")} AS spec
    JOIN ${db("suites")} AS suite ON suite.node_id = spec.suite_id
    WHERE spec.node_id = ${specId}
  `;

  const row = rows[0];
  if (!row) {
    return null;
  }
  return {
    specId: row.spec_id,
    specName: row.spec_name,
    specPath: row.spec_path,
    specContent: row.spec_content,
    specMetadata: asJson<Record<string, unknown>>(row.spec_metadata, {}),
    specEnv: await secrets.openEnv(db, "suite", row.suite_id, row.spec_env),
    specEnvByEnvironment: await secrets.openEnvByEnvironment(
      db,
      "suite",
      row.suite_id,
      row.spec_env_by_environment,
    ),
    specVersion: row.spec_version ?? null,
    specStage: normaliseStage(row.spec_stage),
    suiteId: row.suite_id,
    suiteKey: row.suite_key,
    suiteBaseUrl: row.suite_base_url,
    suiteBaseUrlByEnvironment: parseBaseUrlByEnvironment(
      row.suite_base_url_by_environment,
    ),
    suiteBrowser: row.suite_browser,
    suiteEnv: await secrets.openEnv(db, "suite", row.suite_id, row.suite_env),
    suiteEnvByEnvironment: await secrets.openEnvByEnvironment(
      db,
      "suite",
      row.suite_id,
      row.suite_env_by_environment,
    ),
    assetIds: asJson<string[]>(row.asset_ids, []),
  };
}

export type RunResult = {
  status: RunStatus;
  exitCode: number | null;
  durationMs: number | null;
  browser: string | null;
  baseUrl: string | null;
  env: Record<string, string>;
  error: string | null;
  output: string | null;
  metadata: Record<string, unknown>;
  screenshots?: readonly CapturedScreenshot[];
  traces?: readonly CapturedTrace[];
  tests: readonly {
    title: string;
    fullTitle: string | null;
    state: RunTestState;
    durationMs: number | null;
    errorMessage: string | null;
    errorStack: string | null;
    requests: readonly HttpCall[];
    console?: readonly RunConsoleMessage[];
  }[];
};

export async function recordRun(
  db: Database,
  input: {
    target: RunTarget;
    environment?: string | null;
    triggeredBy: string | null;
    startedAt: string;
    finishedAt: string;
    result: RunResult;
    playwrightVersion?: string | null;
    redact?: boolean;
  },
  config: ObjectStoreConfig = defaultObjectStoreConfig(),
  secrets: SecretService = getDefaultSecretService(),
): Promise<Run> {
  const { target, result } = input;
  const id = `run_${crypto.randomUUID()}`;
  const redact = input.redact !== false;

  const environment = input.environment ?? "dev";
  const baseUrl =
    result.baseUrl ??
    baseUrlForEnvironment(
      target.suiteBaseUrl,
      target.suiteBaseUrlByEnvironment,
      environment,
    );

  const passed = result.tests.filter((test) => test.state === "passed").length;
  const failed = result.tests.filter((test) => test.state === "failed").length;
  const pending = result.tests.length - passed - failed;
  const firstFailure = result.tests.find((test) => test.state === "failed") ?? null;

  const redactedEnv = redact ? redactEnv(result.env) : { value: result.env, count: 0 };
  const env = sanitizeJson(
    await secrets.sealEnv(db, "suite", target.suiteId, redactedEnv.value),
  );
  const metadata = sanitizeJson({
    ...result.metadata,
    specSurface: specSurfaceForMetadata(target.specMetadata),
  });
  const output = result.output === null ? null : stripNullBytes(result.output);
  const error = result.error === null ? null : stripNullBytes(result.error);
  const failedTestName = firstFailure
    ? stripNullBytes(firstFailure.title)
    : null;

  const testPayload = sanitizeJson(
    result.tests.map((test, index) => ({
      node_id: `cytest_${crypto.randomUUID()}`,
      ordinal: index,
      title: test.title,
      full_title: test.fullTitle,
      state: test.state,
      duration_ms: test.durationMs,
      error_message: test.errorMessage,
      error_stack: test.errorStack,
      requests: redact ? redactHttpCalls(test.requests).value : test.requests,
      console: redact
        ? redactConsoleMessages(test.console ?? []).value
        : (test.console ?? []),
    })),
  );

  const testByFullTitle = new Map<string, string>();
  const testByTitle = new Map<string, string>();
  for (const test of testPayload) {
    if (test.full_title) {
      testByFullTitle.set(test.full_title, test.node_id);
    }
    if (test.title) {
      testByTitle.set(test.title, test.node_id);
    }
  }

  const screenshotPayload = sanitizeJson(
    await Promise.all(
      (result.screenshots ?? []).map(async (shot, index) => {
        const fullTitle = shot.titlePath.length > 0 ? shot.titlePath.join(" › ") : "";
        const leafTitle =
          shot.titlePath.length > 0 ? shot.titlePath[shot.titlePath.length - 1]! : "";
        const runTestId =
          (fullTitle ? testByFullTitle.get(fullTitle) : undefined) ??
          (leafTitle ? testByTitle.get(leafTitle) : undefined) ??
          null;
        const stored = await putObject(
          config,
          Buffer.from(shot.dataBase64, "base64"),
        );

        return {
          node_id: `shot_${crypto.randomUUID()}`,
          run_test_id: runTestId,
          ordinal: index,
          phase: shot.phase,
          command: shot.command,
          title: leafTitle || null,
          title_path: shot.titlePath,
          content_type: shot.contentType,
          width: shot.width,
          height: shot.height,
          byte_size: shot.byteSize > 0 ? shot.byteSize : stored.byteSize,
          sha256: stored.sha256,
          storage_path: stored.storagePath,
          captured_at: shot.capturedAt,
        };
      }),
    ),
  );

  const tracePayload = sanitizeJson(
    (result.traces ?? []).map((trace, index) => {
      const fullTitle = trace.titlePath.length > 0 ? trace.titlePath.join(" › ") : "";
      const leafTitle =
        trace.titlePath.length > 0
          ? trace.titlePath[trace.titlePath.length - 1]!
          : (trace.title ?? "");
      const runTestId =
        (fullTitle ? testByFullTitle.get(fullTitle) : undefined) ??
        (leafTitle ? testByTitle.get(leafTitle) : undefined) ??
        null;

      return {
        node_id: `trace_${crypto.randomUUID()}`,
        run_test_id: runTestId,
        ordinal: index,
        title: leafTitle || null,
        title_path: trace.titlePath,
        file_name: trace.fileName,
        content_type: trace.contentType,
        byte_size: trace.byteSize,
        sha256: safeScreenshotSha(trace.dataBase64),
        data: trace.dataBase64,
        captured_at: trace.capturedAt,
      };
    }),
  );

  await db.begin(async (tx) => {
    await tx`
      INSERT INTO ${tx("runs")} (
        node_id, spec_id, suite_id, spec_name, spec_path, suite_key,
        base_url, status, stage, environment, triggered_by, browser, env, exit_code,
        duration_ms, total_tests, passed_tests, failed_tests, pending_tests, failed_test_name,
        error, output, metadata, started_at, finished_at, spec_version,
        playwright_version
      )
      VALUES (
        ${id},
        ${target.specId},
        ${target.suiteId},
        ${target.specName},
        ${target.specPath},
        ${target.suiteKey},
        ${baseUrl},
        ${result.status},
        ${normaliseStage(target.specStage)},
        ${environment},
        ${input.triggeredBy},
        ${result.browser ?? target.suiteBrowser},
        ${jsonbParam(env)}::text::jsonb,
        ${result.exitCode},
        ${result.durationMs},
        ${result.tests.length},
        ${passed},
        ${failed},
        ${pending},
        ${failedTestName},
        ${error},
        ${output},
        ${jsonbParam(metadata)}::text::jsonb,
        ${input.startedAt}::timestamptz,
        ${input.finishedAt}::timestamptz,
        ${target.specVersion ?? null},
        ${input.playwrightVersion ?? null}
      )
    `;

    if (testPayload.length > 0) {
      await tx`
        INSERT INTO ${tx("run_tests")} (
          node_id, run_id, ordinal, title, full_title, state, duration_ms,
          error_message, error_stack, requests, console
        )
        SELECT
          entry->>'node_id',
          ${id},
          (entry->>'ordinal')::int,
          entry->>'title',
          entry->>'full_title',
          entry->>'state',
          NULLIF(entry->>'duration_ms', '')::int,
          entry->>'error_message',
          entry->>'error_stack',
          COALESCE(entry->'requests', '[]'::jsonb),
          COALESCE(entry->'console', '[]'::jsonb)
        FROM jsonb_array_elements(${jsonbParam(testPayload)}::text::jsonb) AS entry
      `;
    }

    if (screenshotPayload.length > 0) {
      await tx`
        INSERT INTO ${tx("run_screenshots")} (
          node_id, run_id, run_test_id, ordinal, phase, command, title,
          title_path, content_type, width, height, byte_size, sha256,
          storage_path, captured_at
        )
        SELECT
          entry->>'node_id',
          ${id},
          entry->>'run_test_id',
          (entry->>'ordinal')::int,
          COALESCE(entry->>'phase', 'step'),
          entry->>'command',
          entry->>'title',
          entry->>'title_path',
          COALESCE(entry->>'content_type', 'image/png'),
          NULLIF(entry->>'width', '')::int,
          NULLIF(entry->>'height', '')::int,
          COALESCE((entry->>'byte_size')::int, 0),
          entry->>'sha256',
          entry->>'storage_path',
          NULLIF(entry->>'captured_at', '')::timestamptz
        FROM jsonb_array_elements(${jsonbParam(screenshotPayload)}::text::jsonb) AS entry
      `;
    }

    if (tracePayload.length > 0) {
      await tx`
        INSERT INTO ${tx("run_traces")} (
          node_id, run_id, run_test_id, ordinal, title, title_path, file_name,
          content_type, byte_size, sha256, data, captured_at
        )
        SELECT
          entry->>'node_id',
          ${id},
          entry->>'run_test_id',
          (entry->>'ordinal')::int,
          entry->>'title',
          entry->>'title_path',
          COALESCE(entry->>'file_name', 'trace.zip'),
          COALESCE(entry->>'content_type', 'application/zip'),
          COALESCE((entry->>'byte_size')::int, 0),
          entry->>'sha256',
          entry->>'data',
          NULLIF(entry->>'captured_at', '')::timestamptz
        FROM jsonb_array_elements(${jsonbParam(tracePayload)}::text::jsonb) AS entry
      `;
    }
  });

  const recorded = await getRun(db, id);
  if (!recorded) {
    throw new Error("recorded run disappeared");
  }

  const digest = evidenceDigest(buildEvidenceManifest(recorded));
  await db`
    UPDATE ${db("runs")}
    SET evidence_digest = ${digest}, evidence_frozen_at = now()
    WHERE node_id = ${id}
  `;

  return (await getRun(db, id))!;
}

export async function createQueuedRun(
  db: Database,
  input: {
    target: RunTarget;
    environment?: string | null;
    triggeredBy: string | null;
    browser: string | null;
    env: Record<string, string>;
    baseUrl: string | null;
    metadata: Record<string, unknown>;
  },
  secrets: SecretService = getDefaultSecretService(),
): Promise<RunRef> {
  const id = `run_${crypto.randomUUID()}`;
  const environment = input.environment ?? "dev";
  const baseUrl =
    input.baseUrl ??
    baseUrlForEnvironment(
      input.target.suiteBaseUrl,
      input.target.suiteBaseUrlByEnvironment,
      environment,
    );
  const sealedEnv = await secrets.sealEnv(
    db,
    "suite",
    input.target.suiteId,
    input.env,
  );

  await db`
    INSERT INTO ${db("runs")} (
      node_id, spec_id, suite_id, spec_name, spec_path, suite_key,
      base_url, status, stage, environment, triggered_by, browser, env, metadata
    )
    VALUES (
      ${id},
      ${input.target.specId},
      ${input.target.suiteId},
      ${input.target.specName},
      ${input.target.specPath},
      ${input.target.suiteKey},
      ${baseUrl},
      'queued',
      ${normaliseStage(input.target.specStage)},
      ${environment},
      ${input.triggeredBy},
      ${input.browser ?? input.target.suiteBrowser},
      ${jsonbParam(sealedEnv)}::text::jsonb,
      ${jsonbParam(input.metadata)}::text::jsonb
    )
  `;

  const rows = await db<RunRow[]>`
    SELECT ${RUN_COLUMNS(db)}
    FROM ${db("runs")} AS run
    WHERE run.node_id = ${id}
  `;

  return toRunRef(rows[0]!);
}

export async function updateRunProgress(
  db: Database,
  runId: string,
  update: {
    status?: RunStatus;
    appendOutput?: string;
    startedAt?: string;
    finishedAt?: string;
    error?: string;
    exitCode?: number;
    durationMs?: number;
  },
): Promise<boolean> {
  const appendOutput =
    update.appendOutput === undefined
      ? undefined
      : stripNullBytes(update.appendOutput);
  const error = update.error === undefined ? undefined : stripNullBytes(update.error);
  const rows = await db<{ node_id: string }[]>`
    UPDATE ${db("runs")} SET
      status = COALESCE(${update.status ?? null}, status),
      output = CASE
        WHEN ${appendOutput ?? null}::text IS NULL THEN output
        ELSE COALESCE(output, '') || ${appendOutput ?? ""}
      END,
      started_at = COALESCE(${update.startedAt ?? null}::timestamptz, started_at),
      finished_at = COALESCE(${update.finishedAt ?? null}::timestamptz, finished_at),
      error = COALESCE(${error ?? null}, error),
      exit_code = COALESCE(${update.exitCode ?? null}, exit_code),
      duration_ms = COALESCE(${update.durationMs ?? null}, duration_ms)
    WHERE node_id = ${runId}
    RETURNING node_id
  `;

  return rows.length > 0;
}

async function removeObjectIfUnreferenced(
  db: Database,
  config: ObjectStoreConfig,
  storagePath: string,
): Promise<void> {
  const rows = await db<{ node_id: string }[]>`
    SELECT node_id
    FROM ${db("run_screenshots")}
    WHERE storage_path = ${storagePath}
    UNION ALL
    SELECT node_id
    FROM ${db("contract_shots")}
    WHERE sha256 = ${storagePath.split("/").pop() ?? storagePath}
    UNION ALL
    SELECT node_id
    FROM ${db("contracts")}
    WHERE artifact_ref = ${storagePath}
    LIMIT 1
  `;
  if (rows.length === 0) {
    await removeObject(config, storagePath);
  }
}

export async function deleteRun(
  db: Database,
  runId: string,
  config: ObjectStoreConfig = defaultObjectStoreConfig(),
): Promise<boolean> {
  const screenshots = await db<{ storage_path: string }[]>`
    SELECT storage_path
    FROM ${db("run_screenshots")}
    WHERE run_id = ${runId} AND storage_path IS NOT NULL
  `;
  const rows = await db<{ node_id: string }[]>`
    DELETE FROM ${db("runs")} WHERE node_id = ${runId} RETURNING node_id
  `;
  if (rows.length === 0) {
    return false;
  }
  const paths = new Set(screenshots.map((row) => row.storage_path).filter(Boolean));
  for (const storagePath of paths) {
    await removeObjectIfUnreferenced(db, config, storagePath);
  }
  return true;
}

export async function runHasSignoff(db: Database, runId: string): Promise<boolean> {
  const rows = await db<{ node_id: string }[]>`
    SELECT node_id FROM ${db("run_signoffs")}
    WHERE target_type = 'run' AND target_id = ${runId}
    LIMIT 1
  `;
  return rows.length > 0;
}

export async function attestEvidence(
  db: Database,
  runId: string,
  attestation: { signature: string; keyId: string | null },
): Promise<boolean> {
  const rows = await db<{ node_id: string }[]>`
    UPDATE ${db("runs")}
    SET evidence_signature = ${attestation.signature}, evidence_key_id = ${attestation.keyId}
    WHERE node_id = ${runId}
    RETURNING node_id
  `;
  return rows.length > 0;
}

export type RunScreenshotData = {
  id: string;
  contentType: string;
  dataBase64: string;
  sha256: string | null;
};

export async function getRunScreenshotsData(
  db: Database,
  runId: string,
  config: ObjectStoreConfig = defaultObjectStoreConfig(),
): Promise<RunScreenshotData[]> {
  const rows = await db<{
    node_id: string;
    content_type: string;
    data: string | null;
    storage_path: string | null;
    sha256: string | null;
  }[]>`
    SELECT node_id, content_type, data, storage_path, sha256
    FROM ${db("run_screenshots")}
    WHERE run_id = ${runId}
    ORDER BY ordinal
  `;

  const out: RunScreenshotData[] = [];
  for (const row of rows) {
    const stored = await readObject(config, row.storage_path);
    const dataBase64 = stored
      ? stored.toString("base64")
      : row.storage_path
        ? ""
        : (row.data ?? "");
    out.push({
      id: row.node_id,
      contentType: row.content_type,
      dataBase64,
      sha256: row.sha256,
    });
  }
  return out;
}

export type RunTraceData = {
  id: string;
  fileName: string;
  contentType: string;
  dataBase64: string;
  sha256: string | null;
};

export async function getRunTracesData(
  db: Database,
  runId: string,
): Promise<RunTraceData[]> {
  const rows = await db<{
    node_id: string;
    file_name: string;
    content_type: string;
    data: string;
    sha256: string | null;
  }[]>`
    SELECT node_id, file_name, content_type, data, sha256
    FROM ${db("run_traces")}
    WHERE run_id = ${runId}
    ORDER BY ordinal
  `;

  return rows.map((row) => ({
    id: row.node_id,
    fileName: row.file_name,
    contentType: row.content_type,
    dataBase64: row.data,
    sha256: row.sha256,
  }));
}

export async function applyEvidenceRetention(
  db: Database,
  days: number,
  config: ObjectStoreConfig = defaultObjectStoreConfig(),
): Promise<{ expired: number }> {
  if (days <= 0) {
    return { expired: 0 };
  }

  const rows = await db<{ node_id: string }[]>`
    UPDATE ${db("runs")} AS run
    SET retain_until = run.finished_at + (${days} * interval '1 day')
    WHERE run.finished_at IS NOT NULL AND run.retain_until IS NULL
    RETURNING run.node_id
  `;

  const expiredShots = await db<{
    node_id: string;
    storage_path: string | null;
  }[]>`
    SELECT shot.node_id, shot.storage_path
    FROM ${db("run_screenshots")} AS shot
    WHERE (shot.storage_path IS NOT NULL OR COALESCE(shot.data, '') <> '')
      AND shot.run_id IN (
        SELECT run.node_id
        FROM ${db("runs")} AS run
        WHERE run.retain_until IS NOT NULL
          AND run.retain_until < now()
          AND NOT EXISTS (
            SELECT 1 FROM ${db("run_signoffs")} AS signoff
            WHERE signoff.target_type = 'run' AND signoff.target_id = run.node_id
          )
      )
  `;

  if (expiredShots.length > 0) {
    const ids = expiredShots.map((shot) => shot.node_id);
    await db`
      UPDATE ${db("run_screenshots")}
      SET storage_path = NULL, data = NULL
      WHERE node_id IN (
        SELECT jsonb_array_elements_text(${jsonbParam(ids)}::text::jsonb)
      )
    `;
    const paths = new Set(
      expiredShots
        .map((shot) => shot.storage_path)
        .filter((path): path is string => Boolean(path)),
    );
    for (const storagePath of paths) {
      await removeObjectIfUnreferenced(db, config, storagePath);
    }
  }

  await db`
    UPDATE ${db("run_traces")} AS trace
    SET data = ''
    WHERE trace.data <> ''
      AND trace.run_id IN (
        SELECT run.node_id
        FROM ${db("runs")} AS run
        WHERE run.retain_until IS NOT NULL
          AND run.retain_until < now()
          AND NOT EXISTS (
            SELECT 1 FROM ${db("run_signoffs")} AS signoff
            WHERE signoff.target_type = 'run' AND signoff.target_id = run.node_id
          )
      )
  `;

  return { expired: rows.length };
}

export async function runSummariesForSpecs(
  db: Database,
  specIds: readonly string[],
): Promise<Map<string, RunSummary>> {
  const ids = specIds.filter(Boolean);
  if (ids.length === 0) {
    return new Map();
  }

  const rows = await db<{ spec_id: string; status: string; count: number | string }[]>`
    SELECT spec_id, status, count(*) AS count
    FROM ${db("runs")}
    WHERE spec_id IN (SELECT jsonb_array_elements_text(${jsonbParam(ids)}::text::jsonb))
    GROUP BY spec_id, status
  `;

  const grouped = new Map<string, { status: RunStatus; count: number }[]>();
  for (const row of rows) {
    const status = asStatus(row.status);
    if (!status) continue;
    const list = grouped.get(row.spec_id) ?? [];
    list.push({ status, count: Number(row.count) });
    grouped.set(row.spec_id, list);
  }

  const summaries = new Map<string, RunSummary>();
  for (const id of ids) {
    const counts = grouped.get(id) ?? [];
    if (counts.length === 0) {
      summaries.set(id, emptyRunSummary());
      continue;
    }

    const summary = emptyRunSummary();
    for (const { status, count } of counts) {
      summary.total += count;
      if (status === "passed") summary.passed += count;
      else if (status === "failed") summary.failed += count;
      else if (status === "errored") summary.errored += count;
      else if (status === "unavailable") summary.unavailable += count;
      else if (status === "cancelled") summary.cancelled += count;
      else summary.running += count;
    }
    summaries.set(id, summary);
  }

  return summaries;
}

export async function latestRunPerSpec(
  db: Database,
  specIds: readonly string[],
): Promise<Map<string, RunRef>> {
  const ids = specIds.filter(Boolean);
  if (ids.length === 0) {
    return new Map();
  }

  const rows = await db<RunRow[]>`
    SELECT DISTINCT ON (run.spec_id) ${RUN_COLUMNS(db)}
    FROM ${db("runs")} AS run
    WHERE run.spec_id IN (SELECT jsonb_array_elements_text(${jsonbParam(ids)}::text::jsonb))
    ORDER BY run.spec_id, run.created_at DESC
  `;

  const result = new Map<string, RunRef>();
  for (const row of rows) {
    if (row.spec_id) {
      result.set(row.spec_id, toRunRef(row));
    }
  }
  return result;
}

export type SuiteStoreOptions = {
  dir?: string;
  screenshotsDir?: string;
  screenshotsConfig?: ObjectStoreConfig;
  secrets?: SecretService;
};

function resolveScreenshotConfig(
  options?: SuiteStoreOptions,
): ObjectStoreConfig {
  if (!options) {
    return defaultObjectStoreConfig();
  }
  if (options.screenshotsConfig) {
    return options.screenshotsConfig;
  }
  if (options.screenshotsDir) {
    return { dir: options.screenshotsDir };
  }
  if (typeof options.dir === "string" && options.dir.length > 0) {
    return { dir: options.dir };
  }
  return defaultObjectStoreConfig();
}

export class SuiteStore {
  constructor(
    private readonly db: Database,
    private readonly screenshotConfig: ObjectStoreConfig = defaultObjectStoreConfig(),
    private readonly secrets: SecretService = getDefaultSecretService(),
  ) {}

  listSuites(filters: { search?: string | null } = {}) {
    return listSuites(this.db, filters);
  }
  getSuite(suiteId: string) {
    return getSuite(this.db, suiteId);
  }
  createSuite(input: SuiteInput, actor: string | null) {
    return createSuite(this.db, input, actor, this.secrets);
  }
  replaceSuite(suiteId: string, input: SuiteInput, actor: string | null) {
    return replaceSuite(this.db, suiteId, input, actor, this.secrets);
  }
  deleteSuite(suiteId: string) {
    return deleteSuite(this.db, suiteId);
  }

  listSpecs(filters: SpecFilters = {}) {
    return listSpecs(this.db, filters);
  }
  getSpec(specId: string) {
    return getSpec(this.db, specId);
  }
  getSpecVersion(specId: string, version: number) {
    return getSpecVersion(this.db, specId, version);
  }
  createSpec(input: SpecInput, actor: string | null) {
    return createSpec(this.db, input, actor, this.secrets);
  }
  replaceSpec(specId: string, input: SpecInput, actor: string | null) {
    return replaceSpec(this.db, specId, input, actor, this.secrets);
  }
  setSpecStage(specId: string, stage: Stage, actor: string | null) {
    return setSpecStage(this.db, specId, stage, actor);
  }
  setSpecQuarantine(
    specId: string,
    input: { quarantined: boolean; reason?: string | null },
    actor: string | null,
  ) {
    return setSpecQuarantine(this.db, specId, input, actor);
  }
  deleteSpec(specId: string) {
    return deleteSpec(this.db, specId);
  }
  getRunTarget(specId: string) {
    return getRunTarget(this.db, specId, this.secrets);
  }
  syncSpecAssets(specId: string, assetIds: readonly string[]) {
    return syncSpecAssets(this.db, specId, assetIds);
  }

  listRuns(filters: RunFilters = {}) {
    return listRuns(this.db, filters);
  }
  getRun(runId: string) {
    return getRun(this.db, runId);
  }
  getRunScreenshot(runId: string, screenshotId: string) {
    return getRunScreenshot(this.db, runId, screenshotId, this.screenshotConfig);
  }
  getRunTrace(runId: string, traceId: string) {
    return getRunTrace(this.db, runId, traceId);
  }
  recordRun(input: Parameters<typeof recordRun>[1]) {
    return recordRun(this.db, input, this.screenshotConfig, this.secrets);
  }
  createQueuedRun(input: Parameters<typeof createQueuedRun>[1]) {
    return createQueuedRun(this.db, input, this.secrets);
  }
  updateRunProgress(runId: string, update: Parameters<typeof updateRunProgress>[2]) {
    return updateRunProgress(this.db, runId, update);
  }
  deleteRun(runId: string) {
    return deleteRun(this.db, runId, this.screenshotConfig);
  }
  runHasSignoff(runId: string) {
    return runHasSignoff(this.db, runId);
  }
  attestEvidence(runId: string, attestation: { signature: string; keyId: string | null }) {
    return attestEvidence(this.db, runId, attestation);
  }
  getRunScreenshotsData(runId: string) {
    return getRunScreenshotsData(this.db, runId, this.screenshotConfig);
  }
  getRunTracesData(runId: string) {
    return getRunTracesData(this.db, runId);
  }
  applyEvidenceRetention(days: number) {
    return applyEvidenceRetention(this.db, days, this.screenshotConfig);
  }
  runSummaries(specIds: readonly string[]) {
    return runSummariesForSpecs(this.db, specIds);
  }
  latestRuns(specIds: readonly string[]) {
    return latestRunPerSpec(this.db, specIds);
  }
}

export function createSuiteStore(
  db: Database,
  options?: SuiteStoreOptions,
): SuiteStore {
  return new SuiteStore(
    db,
    resolveScreenshotConfig(options),
    options?.secrets ?? getDefaultSecretService(),
  );
}

export type SuiteStoreApi = Pick<
  SuiteStore,
  | "listSuites"
  | "getSuite"
  | "createSuite"
  | "replaceSuite"
  | "deleteSuite"
  | "listSpecs"
  | "getSpec"
  | "getSpecVersion"
  | "createSpec"
  | "replaceSpec"
  | "deleteSpec"
  | "getRunTarget"
  | "listRuns"
  | "getRun"
  | "getRunScreenshot"
  | "getRunTrace"
  | "recordRun"
  | "createQueuedRun"
  | "updateRunProgress"
  | "deleteRun"
  | "runHasSignoff"
  | "attestEvidence"
  | "getRunScreenshotsData"
  | "getRunTracesData"
  | "applyEvidenceRetention"
  | "runSummaries"
  | "latestRuns"
> & {
  syncSpecAssets?: SuiteStore["syncSpecAssets"];
  setSpecStage?: SuiteStore["setSpecStage"];
  setSpecQuarantine?: SuiteStore["setSpecQuarantine"];
};
