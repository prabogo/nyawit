CREATE TABLE IF NOT EXISTS api_tokens (
  node_id         TEXT PRIMARY KEY,
  name            TEXT NOT NULL,
  token_prefix    TEXT NOT NULL,
  token_hash      TEXT NOT NULL,
  owner_subject   TEXT NOT NULL,
  owner_username  TEXT,
  created_by      TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_used_at    TIMESTAMPTZ,
  revoked_at      TIMESTAMPTZ
);

CREATE UNIQUE INDEX IF NOT EXISTS api_tokens_hash_idx
  ON api_tokens (token_hash);

CREATE INDEX IF NOT EXISTS api_tokens_created_idx
  ON api_tokens (created_at DESC);
