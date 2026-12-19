CREATE TABLE IF NOT EXISTS environments (
  node_id     TEXT PRIMARY KEY,
  key         TEXT NOT NULL,
  name        TEXT NOT NULL,
  description TEXT,
  is_default  BOOLEAN NOT NULL DEFAULT false,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS environments_key_idx
  ON environments (lower(key));

INSERT INTO environments (node_id, key, name, is_default)
VALUES
  ('env_dev', 'dev', 'Dev', true),
  ('env_staging', 'staging', 'Staging', false),
  ('env_prod', 'prod', 'Prod', false)
ON CONFLICT (node_id) DO NOTHING;
