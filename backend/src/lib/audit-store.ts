import type { Database } from "../db/client";
import { jsonbParam } from "./sanitize";

export type AuditEventInput = {
  actorSub: string | null;
  actorName: string | null;
  action: string;
  subjectType: string | null;
  subjectId: string | null;
  detail?: Record<string, unknown>;
};

export type AuditEvent = {
  id: string;
  actorSub: string | null;
  actorName: string | null;
  action: string;
  subjectType: string | null;
  subjectId: string | null;
  detail: Record<string, unknown>;
  at: string;
};

export async function recordAuditEvent(
  db: Database,
  input: AuditEventInput,
): Promise<AuditEvent> {
  const id = `audit_${crypto.randomUUID()}`;
  const rows = await db<AuditRow[]>`
    INSERT INTO ${db("audit_events")} (
      node_id, actor_sub, actor_name, action, subject_type, subject_id, detail
    )
    VALUES (
      ${id},
      ${input.actorSub},
      ${input.actorName},
      ${input.action},
      ${input.subjectType},
      ${input.subjectId},
      ${jsonbParam(input.detail ?? {})}::text::jsonb
    )
    RETURNING node_id, actor_sub, actor_name, action, subject_type, subject_id, detail, at
  `;
  return toAuditEvent(rows[0]!);
}

export async function listAuditEvents(
  db: Database,
  filters: { subjectType?: string | null; subjectId?: string | null; limit?: number | null } = {},
): Promise<AuditEvent[]> {
  const subjectType = filters.subjectType?.trim() || null;
  const subjectId = filters.subjectId?.trim() || null;
  const limit = filters.limit && filters.limit > 0 ? Math.floor(filters.limit) : 100;

  const rows = await db<AuditRow[]>`
    SELECT node_id, actor_sub, actor_name, action, subject_type, subject_id, detail, at
    FROM ${db("audit_events")}
    WHERE true
      ${subjectType ? db`AND subject_type = ${subjectType}` : db``}
      ${subjectId ? db`AND subject_id = ${subjectId}` : db``}
    ORDER BY at DESC
    LIMIT ${limit}
  `;

  return rows.map(toAuditEvent);
}

type AuditRow = {
  node_id: string;
  actor_sub: string | null;
  actor_name: string | null;
  action: string;
  subject_type: string | null;
  subject_id: string | null;
  detail: unknown;
  at: Date | string | null;
};

function toAuditEvent(row: AuditRow): AuditEvent {
  return {
    id: row.node_id,
    actorSub: row.actor_sub,
    actorName: row.actor_name,
    action: row.action,
    subjectType: row.subject_type,
    subjectId: row.subject_id,
    detail: asJson<Record<string, unknown>>(row.detail, {}),
    at: row.at instanceof Date ? row.at.toISOString() : row.at ?? "",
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