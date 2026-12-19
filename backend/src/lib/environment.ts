import type { Database } from "../db/client";
import { isUniqueViolation } from "./suite-store";

export type Environment = {
  id: string;
  key: string;
  name: string;
  description: string | null;
  isDefault: boolean;
  createdAt: string | null;
  updatedAt: string | null;
};

export type EnvironmentInput = {
  key: string;
  name: string;
  description: string | null;
  isDefault?: boolean;
};

export const DEFAULT_ENVIRONMENT_KEY = "dev";

export const DEFAULT_ENVIRONMENTS = [
  { key: "dev", name: "Dev", isDefault: true },
  { key: "staging", name: "Staging", isDefault: false },
  { key: "prod", name: "Prod", isDefault: false },
] as const;

export function normaliseEnvironmentKey(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function isEnvironmentKey(value: string): boolean {
  return /^[a-z0-9][a-z0-9._-]*$/.test(value);
}

function iso(value: Date | string | null | undefined): string | null {
  if (value === null || value === undefined) {
    return null;
  }
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

type EnvironmentRow = {
  node_id: string;
  key: string;
  name: string;
  description: string | null;
  is_default: boolean;
  created_at: Date | null;
  updated_at: Date | null;
};

function toEnvironment(row: EnvironmentRow): Environment {
  return {
    id: row.node_id,
    key: row.key,
    name: row.name,
    description: row.description,
    isDefault: row.is_default,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
}

export async function listEnvironments(db: Database): Promise<Environment[]> {
  const rows = await db<EnvironmentRow[]>`
    SELECT node_id, key, name, description, is_default, created_at, updated_at
    FROM ${db("environments")}
    ORDER BY is_default DESC, lower(name)
  `;
  return rows.map(toEnvironment);
}

export async function getEnvironment(
  db: Database,
  reference: string,
): Promise<Environment | null> {
  const rows = await db<EnvironmentRow[]>`
    SELECT node_id, key, name, description, is_default, created_at, updated_at
    FROM ${db("environments")}
    WHERE node_id = ${reference} OR lower(key) = lower(${reference})
    LIMIT 1
  `;
  const row = rows[0];
  return row ? toEnvironment(row) : null;
}

export async function defaultEnvironment(db: Database): Promise<Environment | null> {
  const rows = await db<EnvironmentRow[]>`
    SELECT node_id, key, name, description, is_default, created_at, updated_at
    FROM ${db("environments")}
    ORDER BY is_default DESC, lower(name)
    LIMIT 1
  `;
  const row = rows[0];
  return row ? toEnvironment(row) : null;
}

export async function createEnvironment(
  db: Database,
  input: EnvironmentInput,
): Promise<Environment> {
  const id = `env_${crypto.randomUUID()}`;

  await db.begin(async (tx) => {
    if (input.isDefault) {
      await tx`UPDATE ${tx("environments")} SET is_default = false`;
    }
    await tx`
      INSERT INTO ${tx("environments")} (
        node_id, key, name, description, is_default
      )
      VALUES (
        ${id},
        ${input.key},
        ${input.name},
        ${input.description},
        ${input.isDefault ?? false}
      )
    `;
  });

  return (await getEnvironment(db, id))!;
}

export async function updateEnvironment(
  db: Database,
  environmentId: string,
  input: EnvironmentInput,
): Promise<Environment | null> {
  const updated = await db.begin(async (tx) => {
    if (input.isDefault) {
      await tx`UPDATE ${tx("environments")} SET is_default = false`;
    }
    const rows = await tx<{ node_id: string }[]>`
      UPDATE ${tx("environments")} SET
        key = ${input.key},
        name = ${input.name},
        description = ${input.description},
        is_default = ${input.isDefault ?? false},
        updated_at = now()
      WHERE node_id = ${environmentId}
      RETURNING node_id
    `;
    return rows.length > 0;
  });

  return updated ? getEnvironment(db, environmentId) : null;
}

export async function deleteEnvironment(
  db: Database,
  environmentId: string,
): Promise<boolean> {
  const rows = await db<{ node_id: string; is_default: boolean }[]>`
    DELETE FROM ${db("environments")}
    WHERE node_id = ${environmentId} AND is_default = false
    RETURNING node_id, is_default
  `;
  return rows.length > 0;
}

export class EnvironmentStore {
  constructor(private readonly db: Database) {}

  list() {
    return listEnvironments(this.db);
  }
  get(reference: string) {
    return getEnvironment(this.db, reference);
  }
  default() {
    return defaultEnvironment(this.db);
  }
  create(input: EnvironmentInput) {
    return createEnvironment(this.db, input);
  }
  update(environmentId: string, input: EnvironmentInput) {
    return updateEnvironment(this.db, environmentId, input);
  }
  delete(environmentId: string) {
    return deleteEnvironment(this.db, environmentId);
  }
}

export function createEnvironmentStore(db: Database): EnvironmentStore {
  return new EnvironmentStore(db);
}

export type EnvironmentStoreApi = Pick<
  EnvironmentStore,
  "list" | "get" | "default" | "create" | "update" | "delete"
>;

export { isUniqueViolation };