import type { Database } from "../db/client";
import { jsonbParam } from "./sanitize";
import {
  isSignoffDecision,
  type PolicyResult,
  type Signoff,
  type SignoffDecision,
  type SignoffTargetType,
} from "./signoff-model";

export type SignoffInsert = {
  targetType: SignoffTargetType;
  targetId: string;
  decision: SignoffDecision;
  reviewerSub: string | null;
  reviewerName: string | null;
  reviewerEmail: string | null;
  comment: string | null;
  evidenceDigest: string;
  policyResult: PolicyResult;
  signature: string | null;
  keyId: string | null;
  supersedesId: string | null;
  createdAt: string;
};

type SignoffRow = {
  node_id: string;
  target_type: string;
  target_id: string;
  decision: string;
  reviewer_sub: string | null;
  reviewer_name: string | null;
  reviewer_email: string | null;
  comment: string | null;
  evidence_digest: string;
  policy_result: unknown;
  signature: string | null;
  key_id: string | null;
  supersedes_id: string | null;
  created_at: Date | string | null;
  suite_id: string | null;
  suite_key: string | null;
  suite_name: string | null;
  spec_id: string | null;
  spec_name: string | null;
};

const COLUMNS = (db: Database) => db`
  node_id, target_type, target_id, decision, reviewer_sub, reviewer_name,
  reviewer_email, comment, evidence_digest, policy_result, signature, key_id,
  supersedes_id, created_at
`;

const SELECT_COLUMNS = (db: Database) => db`
  signoff.node_id, signoff.target_type, signoff.target_id, signoff.decision,
  signoff.reviewer_sub, signoff.reviewer_name, signoff.reviewer_email,
  signoff.comment, signoff.evidence_digest, signoff.policy_result, signoff.signature,
  signoff.key_id, signoff.supersedes_id, signoff.created_at,
  run.suite_id AS suite_id, run.suite_key AS suite_key, run.spec_id AS spec_id,
  run.spec_name AS spec_name, suite.name AS suite_name
`;

const SIGN_OFF_SOURCE = (db: Database) => db`
  ${db("run_signoffs")} AS signoff
  LEFT JOIN ${db("runs")} AS run
    ON signoff.target_type = 'run' AND run.node_id = signoff.target_id
  LEFT JOIN ${db("suites")} AS suite ON suite.node_id = run.suite_id
`;

export async function insertSignoff(
  db: Database,
  input: SignoffInsert,
): Promise<Signoff> {
  const id = `signoff_${crypto.randomUUID()}`;

  const rows = await db<SignoffRow[]>`
    INSERT INTO ${db("run_signoffs")} (
      node_id, target_type, target_id, decision, reviewer_sub, reviewer_name,
      reviewer_email, comment, evidence_digest, policy_result, signature,
      key_id, supersedes_id, created_at
    )
    VALUES (
      ${id},
      ${input.targetType},
      ${input.targetId},
      ${input.decision},
      ${input.reviewerSub},
      ${input.reviewerName},
      ${input.reviewerEmail},
      ${input.comment},
      ${input.evidenceDigest},
      ${jsonbParam(input.policyResult)}::text::jsonb,
      ${input.signature},
      ${input.keyId},
      ${input.supersedesId},
      ${input.createdAt}::timestamptz
    )
    RETURNING ${COLUMNS(db)}
  `;

  return toSignoff(rows[0]!);
}

export async function getSignoff(
  db: Database,
  signoffId: string,
): Promise<Signoff | null> {
  const rows = await db<SignoffRow[]>`
    SELECT ${SELECT_COLUMNS(db)}
    FROM ${SIGN_OFF_SOURCE(db)}
    WHERE signoff.node_id = ${signoffId}
  `;
  return rows[0] ? toSignoff(rows[0]) : null;
}

export async function latestSignoff(
  db: Database,
  targetType: SignoffTargetType,
  targetId: string,
): Promise<Signoff | null> {
  const rows = await db<SignoffRow[]>`
    SELECT ${SELECT_COLUMNS(db)}
    FROM ${SIGN_OFF_SOURCE(db)}
    WHERE signoff.target_type = ${targetType} AND signoff.target_id = ${targetId}
    ORDER BY signoff.created_at DESC
    LIMIT 1
  `;
  return rows[0] ? toSignoff(rows[0]) : null;
}

export async function latestSignoffsForTargets(
  db: Database,
  targetType: SignoffTargetType,
  targetIds: readonly string[],
): Promise<Map<string, Signoff>> {
  const ids = targetIds.filter((id) => typeof id === "string" && id.length > 0);
  if (ids.length === 0) {
    return new Map();
  }
  const rows = await db<SignoffRow[]>`
    SELECT DISTINCT ON (signoff.target_id) ${SELECT_COLUMNS(db)}
    FROM ${SIGN_OFF_SOURCE(db)}
    WHERE signoff.target_type = ${targetType}
      AND signoff.target_id IN (
        SELECT jsonb_array_elements_text(${jsonbParam(ids)}::text::jsonb)
      )
    ORDER BY signoff.target_id, signoff.created_at DESC
  `;
  const result = new Map<string, Signoff>();
  for (const row of rows) {
    result.set(row.target_id, toSignoff(row));
  }
  return result;
}

export async function listSignoffs(
  db: Database,
  filters: { targetType?: string | null; targetId?: string | null; decision?: string | null; limit?: number | null } = {},
): Promise<Signoff[]> {
  const targetType = filters.targetType?.trim() || null;
  const targetId = filters.targetId?.trim() || null;
  const decision = filters.decision?.trim() || null;
  const limit = filters.limit && filters.limit > 0 ? Math.floor(filters.limit) : 200;

  const rows = await db<SignoffRow[]>`
    SELECT ${SELECT_COLUMNS(db)}
    FROM ${SIGN_OFF_SOURCE(db)}
    WHERE true
      ${targetType ? db`AND signoff.target_type = ${targetType}` : db``}
      ${targetId ? db`AND signoff.target_id = ${targetId}` : db``}
      ${decision ? db`AND signoff.decision = ${decision}` : db``}
    ORDER BY signoff.created_at DESC
    LIMIT ${limit}
  `;

  return rows.map(toSignoff);
}

function toSignoff(row: SignoffRow): Signoff {
  return {
    id: row.node_id,
    targetType:
      row.target_type === "flow_run"
        ? "flow_run"
        : row.target_type === "contract"
          ? "contract"
          : "run",
    targetId: row.target_id,
    decision: isSignoffDecision(row.decision) ? row.decision : "needs_work",
    reviewerSub: row.reviewer_sub,
    reviewerName: row.reviewer_name,
    reviewerEmail: row.reviewer_email,
    comment: row.comment,
    evidenceDigest: row.evidence_digest,
    policyResult: asJson<PolicyResult>(row.policy_result, { passed: false, checks: [] }),
    signature: row.signature,
    keyId: row.key_id,
    supersedesId: row.supersedes_id,
    createdAt:
      row.created_at instanceof Date
        ? row.created_at.toISOString()
        : row.created_at ?? "",
    suiteId: row.suite_id ?? null,
    suiteKey: row.suite_key ?? null,
    suiteName: row.suite_name ?? null,
    specId: row.spec_id ?? null,
    specName: row.spec_name ?? null,
  };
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