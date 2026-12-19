CREATE TABLE IF NOT EXISTS schema_migrations (
  name              TEXT PRIMARY KEY,
  applied_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS suites (
  node_id                   TEXT PRIMARY KEY,
  key                       TEXT NOT NULL,
  name                      TEXT NOT NULL,
  base_url                  TEXT,
  env                       JSONB NOT NULL DEFAULT '{}'::jsonb,
  env_by_environment        JSONB NOT NULL DEFAULT '{}'::jsonb,
  base_url_by_environment   JSONB NOT NULL DEFAULT '{}'::jsonb,
  browser                   TEXT,
  spec_pattern              TEXT NOT NULL DEFAULT 'e2e/**/*.spec.ts',
  description               TEXT,
  metadata                  JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by                TEXT,
  updated_by                TEXT,
  created_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS suites_key_idx
  ON suites (lower(key));

CREATE TABLE IF NOT EXISTS specs (
  node_id              TEXT PRIMARY KEY,
  suite_id             TEXT NOT NULL
                         REFERENCES suites (node_id)
                         ON DELETE CASCADE ON UPDATE CASCADE,
  path                 TEXT NOT NULL,
  name                 TEXT NOT NULL,
  description          TEXT,
  content              TEXT NOT NULL,
  checksum             TEXT NOT NULL,
  size_bytes           INTEGER NOT NULL,
  env                  JSONB NOT NULL DEFAULT '{}'::jsonb,
  env_by_environment   JSONB NOT NULL DEFAULT '{}'::jsonb,
  metadata             JSONB NOT NULL DEFAULT '{}'::jsonb,
  stage                TEXT NOT NULL DEFAULT 'green',
  quarantined          BOOLEAN NOT NULL DEFAULT false,
  quarantine_reason    TEXT,
  quarantined_by       TEXT,
  quarantined_at       TIMESTAMPTZ,
  created_by           TEXT,
  updated_by           TEXT,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS specs_suite_path_idx
  ON specs (suite_id, lower(path));

CREATE INDEX IF NOT EXISTS specs_suite_idx
  ON specs (suite_id, lower(name));

CREATE INDEX IF NOT EXISTS specs_quarantined_idx
  ON specs (quarantined)
  WHERE quarantined;

CREATE TABLE IF NOT EXISTS spec_versions (
  node_id     TEXT PRIMARY KEY,
  spec_id     TEXT NOT NULL
                REFERENCES specs (node_id)
                ON DELETE CASCADE ON UPDATE CASCADE,
  version     INTEGER NOT NULL,
  content     TEXT NOT NULL,
  checksum    TEXT NOT NULL,
  size_bytes  INTEGER NOT NULL,
  created_by  TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS spec_versions_unique_idx
  ON spec_versions (spec_id, version);

CREATE TABLE IF NOT EXISTS runs (
  node_id              TEXT PRIMARY KEY,
  spec_id              TEXT
                         REFERENCES specs (node_id)
                         ON DELETE SET NULL ON UPDATE CASCADE,
  suite_id             TEXT
                         REFERENCES suites (node_id)
                         ON DELETE SET NULL ON UPDATE CASCADE,
  spec_name            TEXT,
  spec_path            TEXT,
  suite_key            TEXT,
  base_url             TEXT,
  status               TEXT NOT NULL DEFAULT 'queued',
  triggered_by         TEXT,
  browser              TEXT,
  env                  JSONB NOT NULL DEFAULT '{}'::jsonb,
  environment          TEXT NOT NULL DEFAULT 'dev',
  stage                TEXT NOT NULL DEFAULT 'green',
  spec_version         INTEGER,
  playwright_version   TEXT,
  evidence_digest      TEXT,
  evidence_signature   TEXT,
  evidence_key_id      TEXT,
  evidence_frozen_at   TIMESTAMPTZ,
  retain_until         TIMESTAMPTZ,
  cycle_id             TEXT,
  exit_code            INTEGER,
  duration_ms          INTEGER,
  total_tests          INTEGER NOT NULL DEFAULT 0,
  passed_tests         INTEGER NOT NULL DEFAULT 0,
  failed_tests         INTEGER NOT NULL DEFAULT 0,
  pending_tests        INTEGER NOT NULL DEFAULT 0,
  failed_test_name     TEXT,
  error                TEXT,
  output               TEXT,
  metadata             JSONB NOT NULL DEFAULT '{}'::jsonb,
  started_at           TIMESTAMPTZ,
  finished_at          TIMESTAMPTZ,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS runs_spec_idx
  ON runs (spec_id, created_at DESC);

CREATE INDEX IF NOT EXISTS runs_status_idx
  ON runs (status, created_at DESC);

CREATE INDEX IF NOT EXISTS runs_suite_idx
  ON runs (suite_id, created_at DESC);

CREATE INDEX IF NOT EXISTS runs_evidence_digest_idx
  ON runs (evidence_digest);

CREATE INDEX IF NOT EXISTS runs_cycle_idx
  ON runs (cycle_id);

CREATE TABLE IF NOT EXISTS run_tests (
  node_id        TEXT PRIMARY KEY,
  run_id         TEXT NOT NULL
                   REFERENCES runs (node_id)
                   ON DELETE CASCADE ON UPDATE CASCADE,
  ordinal        INTEGER NOT NULL,
  title          TEXT NOT NULL,
  full_title     TEXT,
  state          TEXT NOT NULL,
  duration_ms    INTEGER,
  error_message  TEXT,
  error_stack    TEXT,
  requests       JSONB NOT NULL DEFAULT '[]'::jsonb,
  console        JSONB NOT NULL DEFAULT '[]'::jsonb
);

CREATE UNIQUE INDEX IF NOT EXISTS run_tests_order_idx
  ON run_tests (run_id, ordinal);

CREATE INDEX IF NOT EXISTS run_tests_state_idx
  ON run_tests (run_id, state);
