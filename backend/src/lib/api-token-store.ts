import { createHash, randomBytes } from "node:crypto";

import type { Database } from "../db/client";


export const API_TOKEN_PREFIX = "nyawit_mcp_";

export type ApiToken = {
  id: string;
  name: string;
  prefix: string;
  ownerSubject: string;
  ownerUsername: string | null;
  createdBy: string | null;
  createdAt: string | null;
  lastUsedAt: string | null;
  revokedAt: string | null;
};

export type CreateApiTokenInput = {
  name: string;
  ownerSubject: string;
  ownerUsername: string | null;
  createdBy: string | null;
};

export type CreatedApiToken = {
  token: ApiToken;
  secret: string;
};

type ApiTokenRow = {
  node_id: string;
  name: string;
  token_prefix: string;
  owner_subject: string;
  owner_username: string | null;
  created_by: string | null;
  created_at: Date | null;
  last_used_at: Date | null;
  revoked_at: Date | null;
};

function iso(value: Date | string | null | undefined): string | null {
  if (value === null || value === undefined) {
    return null;
  }
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function toApiToken(row: ApiTokenRow): ApiToken {
  return {
    id: row.node_id,
    name: row.name,
    prefix: row.token_prefix,
    ownerSubject: row.owner_subject,
    ownerUsername: row.owner_username,
    createdBy: row.created_by,
    createdAt: iso(row.created_at),
    lastUsedAt: iso(row.last_used_at),
    revokedAt: iso(row.revoked_at),
  };
}

export function hashApiToken(secret: string): string {
  return createHash("sha256").update(secret, "utf8").digest("hex");
}

export function mintApiTokenSecret(): string {
  return `${API_TOKEN_PREFIX}${randomBytes(32).toString("base64url")}`;
}

function tokenPrefix(secret: string): string {
  return secret.slice(0, API_TOKEN_PREFIX.length + 7);
}

type ApiTokenStoreApi = {
  listTokens(): Promise<ApiToken[]>;
  createToken(input: CreateApiTokenInput): Promise<CreatedApiToken>;
  revokeToken(id: string): Promise<boolean>;
  verifyToken(secret: string): Promise<ApiToken | null>;
};

export function createApiTokenStore(db: Database): ApiTokenStoreApi {
  return {
    async listTokens() {
      const rows = await db<ApiTokenRow[]>`
        SELECT
          node_id, name, token_prefix, owner_subject, owner_username,
          created_by, created_at, last_used_at, revoked_at
        FROM ${db("api_tokens")}
        ORDER BY created_at DESC
      `;
      return rows.map(toApiToken);
    },

    async createToken(input) {
      const secret = mintApiTokenSecret();
      const id = `tok_${crypto.randomUUID()}`;

      await db`
        INSERT INTO ${db("api_tokens")} (
          node_id, name, token_prefix, token_hash,
          owner_subject, owner_username, created_by
        )
        VALUES (
          ${id},
          ${input.name},
          ${tokenPrefix(secret)},
          ${hashApiToken(secret)},
          ${input.ownerSubject},
          ${input.ownerUsername},
          ${input.createdBy}
        )
      `;

      const rows = await db<ApiTokenRow[]>`
        SELECT
          node_id, name, token_prefix, owner_subject, owner_username,
          created_by, created_at, last_used_at, revoked_at
        FROM ${db("api_tokens")}
        WHERE node_id = ${id}
      `;

      return { token: toApiToken(rows[0]!), secret };
    },

    async revokeToken(id) {
      const rows = await db<{ node_id: string }[]>`
        UPDATE ${db("api_tokens")}
        SET revoked_at = COALESCE(revoked_at, now())
        WHERE node_id = ${id}
        RETURNING node_id
      `;
      return rows.length > 0;
    },

    async verifyToken(secret) {
      const rows = await db<ApiTokenRow[]>`
        SELECT
          node_id, name, token_prefix, owner_subject, owner_username,
          created_by, created_at, last_used_at, revoked_at
        FROM ${db("api_tokens")}
        WHERE token_hash = ${hashApiToken(secret)}
          AND revoked_at IS NULL
        LIMIT 1
      `;

      const row = rows[0];
      if (!row) {
        return null;
      }

      await db`
        UPDATE ${db("api_tokens")} SET last_used_at = now() WHERE node_id = ${row.node_id}
      `.catch(() => undefined);

      return toApiToken(row);
    },
  };
}

export type { ApiTokenStoreApi };
