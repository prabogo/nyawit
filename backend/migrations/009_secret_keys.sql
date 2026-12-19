CREATE TABLE IF NOT EXISTS secret_keys (
  node_id      TEXT PRIMARY KEY,
  scope        TEXT NOT NULL,
  scope_id     TEXT NOT NULL,
  provider     TEXT NOT NULL,
  kek_id       TEXT NOT NULL,
  wrapped_dek  TEXT NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS secret_keys_scope_idx
  ON secret_keys (scope, scope_id);

