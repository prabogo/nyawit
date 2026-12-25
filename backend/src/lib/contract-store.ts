import type { Database } from "../db/client";
import type { MockupConfig } from "../config";
import { jsonbParam } from "./sanitize";
import {
  isContractKind,
  isContractProvenance,
  isContractStatus,
  isContractVerdict,
  type Contract,
  type ContractArtifact,
  type ContractEvaluation,
  type ContractKind,
  type ContractProvenance,
  type ContractShot,
  type ContractStatus,
  type ContractUsage,
  type ContractVerdict,
  type ContractViolation,
  type DesignManifest,
} from "./contract-model";

type ContractRow = {
  node_id: string;
  kind: string;
  subject: string;
  schema_version: string;
  digest: string;
  artifact_ref: string;
  artifact: unknown;
  status: string;
  provenance: string;
  source_run_id: string | null;
  supersedes_id: string | null;
  created_by: string | null;
  created_at: Date | string | null;
  approved_digest: string | null;
  approved_at: Date | string | null;
  approved_by: string | null;
};

type ContractShotRow = {
  node_id: string;
  contract_id: string;
  path: string;
  viewport: string;
  sha256: string;
  byte_size: number;
  captured_at: Date | string | null;
};

type EvaluationRow = {
  node_id: string;
  contract_id: string;
  run_id: string | null;
  spec_id: string | null;
  verdict: string;
  violations: unknown;
  artifact_digest: string | null;
  created_at: Date | string | null;
};

function iso(value: Date | string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function asJson<T>(value: unknown, fallback: T): T {
  if (value === null || value === undefined) return fallback;
  if (typeof value === "string") {
    try {
      return JSON.parse(value) as T;
    } catch {
      return fallback;
    }
  }
  return value as T;
}

export type ContractConfig = {
  mockups: MockupConfig;
  portalPublicUrl: string;
};

function manifestOf(artifact: unknown): DesignManifest | null {
  if (!artifact || typeof artifact !== "object" || Array.isArray(artifact)) {
    return null;
  }
  const record = artifact as Record<string, unknown>;
  if (typeof record.name !== "string" || !Array.isArray(record.routes)) {
    return null;
  }
  return {
    name: record.name,
    routes: Array.isArray(record.routes)
      ? record.routes
          .filter((entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === "object")
          .map((entry) => ({
            path: typeof entry.path === "string" ? entry.path : "",
            ...(typeof entry.label === "string" ? { label: entry.label } : {}),
          }))
      : [],
    viewports: Array.isArray(record.viewports) ? record.viewports.map(String) : [],
    states: Array.isArray(record.states) ? record.states.map(String) : [],
    testIds: Array.isArray(record.testIds) ? record.testIds.map(String) : [],
  };
}

function warningsOf(artifact: unknown): string[] {
  if (!artifact || typeof artifact !== "object" || Array.isArray(artifact)) {
    return [];
  }
  const warnings = (artifact as Record<string, unknown>).warnings;
  return Array.isArray(warnings) ? warnings.filter((entry): entry is string => typeof entry === "string") : [];
}

function cleanArtifact(artifact: unknown): ContractArtifact | Record<string, unknown> {
  if (artifact && typeof artifact === "object" && !Array.isArray(artifact)) {
    const record = { ...(artifact as Record<string, unknown>) };
    delete record.warnings;
    return record;
  }
  return {};
}

function mockupUrlFor(kind: ContractKind, digest: string, config: ContractConfig): string | null {
  if (kind !== "ui-mockup") {
    return null;
  }
  return `${config.mockups.publicUrl}/${digest}/`;
}

function toContract(row: ContractRow, config: ContractConfig): Contract {
  const kind = isContractKind(row.kind) ? row.kind : "api-schema";
  const clean = cleanArtifact(row.artifact);
  return {
    id: row.node_id,
    kind,
    subject: row.subject,
    schemaVersion: row.schema_version,
    digest: row.digest,
    artifactRef: row.artifact_ref,
    artifact: clean,
    status: isContractStatus(row.status) ? row.status : "draft",
    provenance: isContractProvenance(row.provenance) ? row.provenance : "authored",
    sourceRunId: row.source_run_id,
    supersedesId: row.supersedes_id,
    createdBy: row.created_by,
    createdAt: iso(row.created_at),
    approvedDigest: row.approved_digest,
    approvedAt: iso(row.approved_at),
    approvedBy: row.approved_by,
    manifest: kind === "ui-mockup" ? manifestOf(row.artifact) : null,
    warnings: warningsOf(row.artifact),
    reviewUrl: `${config.portalPublicUrl.replace(/\/+$/, "")}/dashboard/review/contracts/${row.node_id}`,
    mockupUrl: mockupUrlFor(kind, row.digest, config),
    latestSignoff: null,
    previousRejection: null,
    usages: [],
  };
}

const COLUMNS = (db: Database) => db`
  node_id, kind, subject, schema_version, digest, artifact_ref, artifact,
  status, provenance, source_run_id, supersedes_id, created_by, created_at,
  approved_digest, approved_at, approved_by
`;

export type InsertContractInput = {
  kind: ContractKind;
  subject: string;
  digest: string;
  artifactRef: string;
  artifact: ContractArtifact | Record<string, unknown>;
  provenance: ContractProvenance;
  sourceRunId: string | null;
  supersedesId: string | null;
  createdBy: string | null;
};

export async function insertContract(
  db: Database,
  input: InsertContractInput,
): Promise<string> {
  const id = `contract_${crypto.randomUUID()}`;
  await db`
    INSERT INTO ${db("contracts")} (
      node_id, kind, subject, digest, artifact_ref, artifact, status,
      provenance, source_run_id, supersedes_id, created_by
    )
    VALUES (
      ${id}, ${input.kind}, ${input.subject}, ${input.digest},
      ${input.artifactRef}, ${jsonbParam(input.artifact)}::text::jsonb,
      ${"draft"}, ${input.provenance}, ${input.sourceRunId},
      ${input.supersedesId}, ${input.createdBy}
    )
  `;
  return id;
}

export async function getContractById(
  db: Database,
  id: string,
  config: ContractConfig,
): Promise<Contract | null> {
  const rows = await db<ContractRow[]>`
    SELECT ${COLUMNS(db)} FROM ${db("contracts")} WHERE node_id = ${id}
  `;
  return rows[0] ? toContract(rows[0], config) : null;
}

export async function getContractByDigest(
  db: Database,
  subject: string,
  kind: ContractKind,
  digest: string,
  config: ContractConfig,
): Promise<Contract | null> {
  const rows = await db<ContractRow[]>`
    SELECT ${COLUMNS(db)}
    FROM ${db("contracts")}
    WHERE subject = ${subject} AND kind = ${kind} AND digest = ${digest}
    ORDER BY created_at DESC
    LIMIT 1
  `;
  return rows[0] ? toContract(rows[0], config) : null;
}

export async function getApprovedContract(
  db: Database,
  subject: string,
  kind: ContractKind,
  config: ContractConfig,
): Promise<Contract | null> {
  const rows = await db<ContractRow[]>`
    SELECT ${COLUMNS(db)}
    FROM ${db("contracts")}
    WHERE subject = ${subject} AND kind = ${kind} AND status = 'approved'
    ORDER BY created_at DESC
    LIMIT 1
  `;
  return rows[0] ? toContract(rows[0], config) : null;
}

export async function listContracts(
  db: Database,
  config: ContractConfig,
  filters: { kind?: string | null; status?: string | null; subject?: string | null; limit?: number | null } = {},
): Promise<Contract[]> {
  const kind = filters.kind?.trim() || null;
  const status = filters.status?.trim() || null;
  const subject = filters.subject?.trim() || null;
  const limit = filters.limit && filters.limit > 0 ? Math.floor(filters.limit) : 200;
  const rows = await db<ContractRow[]>`
    SELECT ${COLUMNS(db)}
    FROM ${db("contracts")}
    WHERE true
      ${kind ? db`AND kind = ${kind}` : db``}
      ${status ? db`AND status = ${status}` : db``}
      ${subject ? db`AND subject = ${subject}` : db``}
    ORDER BY created_at DESC
    LIMIT ${limit}
  `;
  return rows.map((row) => toContract(row, config));
}

export async function getContractIdForSpec(
  db: Database,
  specId: string,
  route: string,
): Promise<string | null> {
  const rows = await db<{ contract_id: string }[]>`
    SELECT cs.contract_id
    FROM ${db("contract_specs")} AS cs
    JOIN ${db("contracts")} AS c ON c.node_id = cs.contract_id
    WHERE cs.spec_id = ${specId}
      AND cs.route = ${route}
      AND c.kind = 'ui-mockup'
    LIMIT 1
  `;
  return rows[0]?.contract_id ?? null;
}

export async function upsertContractSpec(
  db: Database,
  input: { contractId: string; specId: string; route: string },
): Promise<void> {
  const id = `cspec_${crypto.randomUUID()}`;
  await db`
    INSERT INTO ${db("contract_specs")} (node_id, contract_id, spec_id, route)
    VALUES (${id}, ${input.contractId}, ${input.specId}, ${input.route})
    ON CONFLICT (spec_id, route)
    DO UPDATE SET contract_id = EXCLUDED.contract_id
  `;
}

export async function listContractUsages(
  db: Database,
  contractIds: readonly string[],
): Promise<Map<string, ContractUsage[]>> {
  const usages = new Map<string, ContractUsage[]>();
  if (contractIds.length === 0) {
    return usages;
  }
  const rows = await db<{ contract_id: string; spec_id: string; route: string }[]>`
    SELECT contract_id, spec_id, route
    FROM ${db("contract_specs")}
    WHERE contract_id IN (
      SELECT jsonb_array_elements_text(${jsonbParam(contractIds)}::text::jsonb)
    )
    ORDER BY spec_id, route
  `;
  for (const row of rows) {
    const list = usages.get(row.contract_id) ?? [];
    list.push({ specId: row.spec_id, route: row.route });
    usages.set(row.contract_id, list);
  }
  return usages;
}

export async function listSubjectHistory(
  db: Database,
  config: ContractConfig,
  subject: string,
  kind: ContractKind,
): Promise<Contract[]> {
  const rows = await db<ContractRow[]>`
    SELECT ${COLUMNS(db)}
    FROM ${db("contracts")}
    WHERE subject = ${subject} AND kind = ${kind}
    ORDER BY created_at DESC
  `;
  return rows.map((row) => toContract(row, config));
}

export async function previousContract(
  db: Database,
  config: ContractConfig,
  subject: string,
  kind: ContractKind,
  currentId: string,
): Promise<Contract | null> {
  const rows = await db<ContractRow[]>`
    SELECT ${COLUMNS(db)}
    FROM ${db("contracts")}
    WHERE subject = ${subject} AND kind = ${kind} AND node_id <> ${currentId}
      AND status IN ('approved','stale')
    ORDER BY created_at DESC
    LIMIT 1
  `;
  return rows[0] ? toContract(rows[0], config) : null;
}

export async function markSubjectStale(
  db: Database,
  subject: string,
  kind: ContractKind,
): Promise<string | null> {
  const rows = await db<{ node_id: string }[]>`
    UPDATE ${db("contracts")}
    SET status = 'stale'
    WHERE subject = ${subject} AND kind = ${kind} AND status = 'approved'
    RETURNING node_id
  `;
  return rows[0]?.node_id ?? null;
}

export async function latestRejectedContractId(
  db: Database,
  subject: string,
  kind: ContractKind,
): Promise<string | null> {
  const rows = await db<{ node_id: string }[]>`
    SELECT node_id
    FROM ${db("contracts")}
    WHERE subject = ${subject} AND kind = ${kind} AND status = 'rejected'
    ORDER BY created_at DESC
    LIMIT 1
  `;
  return rows[0]?.node_id ?? null;
}

export async function setContractStatus(
  db: Database,
  id: string,
  status: ContractStatus,
): Promise<boolean> {
  const rows = await db<{ node_id: string }[]>`
    UPDATE ${db("contracts")}
    SET status = ${status}
    WHERE node_id = ${id}
    RETURNING node_id
  `;
  return rows.length > 0;
}

export async function approveContractRow(
  db: Database,
  input: {
    id: string;
    digest: string;
    approvedBy: string;
    provenance?: ContractProvenance;
  },
): Promise<boolean> {
  const rows = await db<{ node_id: string }[]>`
    UPDATE ${db("contracts")}
    SET status = 'approved',
        approved_digest = ${input.digest},
        approved_at = now(),
        approved_by = ${input.approvedBy},
        provenance = COALESCE(${input.provenance ?? null}, provenance)
    WHERE node_id = ${input.id}
    RETURNING node_id
  `;
  return rows.length > 0;
}

export async function insertContractShot(
  db: Database,
  input: {
    contractId: string;
    path: string;
    viewport: string;
    sha256: string;
    byteSize: number;
  },
): Promise<ContractShot> {
  const id = `shot_${crypto.randomUUID()}`;
  const rows = await db<ContractShotRow[]>`
    INSERT INTO ${db("contract_shots")} (
      node_id, contract_id, path, viewport, sha256, byte_size
    )
    VALUES (
      ${id}, ${input.contractId}, ${input.path}, ${input.viewport},
      ${input.sha256}, ${input.byteSize}
    )
    RETURNING node_id, contract_id, path, viewport, sha256, byte_size, captured_at
  `;
  const row = rows[0]!;
  return {
    id: row.node_id,
    contractId: row.contract_id,
    path: row.path,
    viewport: row.viewport,
    sha256: row.sha256,
    byteSize: Number(row.byte_size) || 0,
    capturedAt: iso(row.captured_at),
  };
}

export async function listContractShots(
  db: Database,
  contractId: string,
): Promise<ContractShot[]> {
  const rows = await db<ContractShotRow[]>`
    SELECT node_id, contract_id, path, viewport, sha256, byte_size, captured_at
    FROM ${db("contract_shots")}
    WHERE contract_id = ${contractId}
    ORDER BY path, viewport
  `;
  return rows.map((row) => ({
    id: row.node_id,
    contractId: row.contract_id,
    path: row.path,
    viewport: row.viewport,
    sha256: row.sha256,
    byteSize: Number(row.byte_size) || 0,
    capturedAt: iso(row.captured_at),
  }));
}

export async function insertContractEvaluation(
  db: Database,
  input: {
    contractId: string;
    runId: string | null;
    specId: string | null;
    verdict: ContractVerdict;
    violations: ContractViolation[];
    artifactDigest: string | null;
  },
): Promise<ContractEvaluation> {
  const id = `ceval_${crypto.randomUUID()}`;
  const rows = await db<EvaluationRow[]>`
    INSERT INTO ${db("contract_evaluations")} (
      node_id, contract_id, run_id, spec_id, verdict, violations, artifact_digest
    )
    VALUES (
      ${id}, ${input.contractId}, ${input.runId}, ${input.specId},
      ${input.verdict}, ${jsonbParam(input.violations)}::text::jsonb,
      ${input.artifactDigest}
    )
    RETURNING node_id, contract_id, run_id, spec_id, verdict, violations,
              artifact_digest, created_at
  `;
  const row = rows[0]!;
  return {
    id: row.node_id,
    contractId: row.contract_id,
    runId: row.run_id,
    specId: row.spec_id,
    verdict: isContractVerdict(row.verdict) ? row.verdict : "contract_violation",
    violations: asJson<ContractViolation[]>(row.violations, []),
    artifactDigest: row.artifact_digest,
    createdAt: iso(row.created_at),
  };
}

export async function listContractEvaluations(
  db: Database,
  filters: { contractId?: string | null; runId?: string | null; limit?: number | null } = {},
): Promise<ContractEvaluation[]> {
  const limit = filters.limit && filters.limit > 0 ? Math.floor(filters.limit) : 100;
  const rows = await db<EvaluationRow[]>`
    SELECT node_id, contract_id, run_id, spec_id, verdict, violations,
           artifact_digest, created_at
    FROM ${db("contract_evaluations")}
    WHERE true
      ${filters.contractId ? db`AND contract_id = ${filters.contractId}` : db``}
      ${filters.runId ? db`AND run_id = ${filters.runId}` : db``}
    ORDER BY created_at DESC
    LIMIT ${limit}
  `;
  return rows.map((row) => ({
    id: row.node_id,
    contractId: row.contract_id,
    runId: row.run_id,
    specId: row.spec_id,
    verdict: isContractVerdict(row.verdict) ? row.verdict : "contract_violation",
    violations: asJson<ContractViolation[]>(row.violations, []),
    artifactDigest: row.artifact_digest,
    createdAt: iso(row.created_at),
  }));
}

export async function pinnedObjectReferences(
  db: Database,
): Promise<{ artifactRefs: string[]; shotDigests: string[] }> {
  const artifacts = await db<{ artifact_ref: string }[]>`
    SELECT DISTINCT artifact_ref FROM ${db("contracts")}
  `;
  const shots = await db<{ sha256: string }[]>`
    SELECT DISTINCT sha256 FROM ${db("contract_shots")}
  `;
  return {
    artifactRefs: artifacts.map((row) => row.artifact_ref),
    shotDigests: shots.map((row) => row.sha256),
  };
}
