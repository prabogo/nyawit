CREATE TABLE IF NOT EXISTS e2e_flows (
  node_id            TEXT PRIMARY KEY,
  key                TEXT NOT NULL,
  name               TEXT NOT NULL,
  description        TEXT,
  env                JSONB NOT NULL DEFAULT '{}'::jsonb,
  env_by_environment JSONB NOT NULL DEFAULT '{}'::jsonb,
  metadata           JSONB NOT NULL DEFAULT '{}'::jsonb,
  stage              TEXT NOT NULL DEFAULT 'green',
  created_by         TEXT,
  updated_by         TEXT,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS e2e_flows_key_idx
  ON e2e_flows (lower(key));

CREATE TABLE IF NOT EXISTS e2e_flow_steps (
  node_id        TEXT PRIMARY KEY,
  flow_id        TEXT NOT NULL
                   REFERENCES e2e_flows (node_id)
                   ON DELETE CASCADE ON UPDATE CASCADE,
  ordinal        INTEGER NOT NULL,
  kind           TEXT NOT NULL,
  spec_id        TEXT
                   REFERENCES specs (node_id)
                   ON DELETE SET NULL ON UPDATE CASCADE,
  name_override  TEXT,
  delay_seconds  INTEGER NOT NULL DEFAULT 1,
  metadata       JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS e2e_flow_steps_order_idx
  ON e2e_flow_steps (flow_id, ordinal);

CREATE INDEX IF NOT EXISTS e2e_flow_steps_spec_idx
  ON e2e_flow_steps (spec_id);

CREATE TABLE IF NOT EXISTS e2e_flow_runs (
  node_id          TEXT PRIMARY KEY,
  flow_id          TEXT
                     REFERENCES e2e_flows (node_id)
                     ON DELETE SET NULL ON UPDATE CASCADE,
  flow_key         TEXT,
  flow_name        TEXT,
  env              JSONB NOT NULL DEFAULT '{}'::jsonb,
  environment      TEXT NOT NULL DEFAULT 'dev',
  stage            TEXT NOT NULL DEFAULT 'green',
  status           TEXT NOT NULL,
  total_steps      INTEGER NOT NULL DEFAULT 0,
  passed_steps     INTEGER NOT NULL DEFAULT 0,
  failed_steps     INTEGER NOT NULL DEFAULT 0,
  skipped_steps    INTEGER NOT NULL DEFAULT 0,
  duration_ms      INTEGER,
  failed_step_name TEXT,
  error            TEXT,
  metadata         JSONB NOT NULL DEFAULT '{}'::jsonb,
  triggered_by     TEXT,
  started_at       TIMESTAMPTZ,
  finished_at      TIMESTAMPTZ,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS e2e_flow_runs_flow_idx
  ON e2e_flow_runs (flow_id, created_at DESC);

CREATE INDEX IF NOT EXISTS e2e_flow_runs_status_idx
  ON e2e_flow_runs (status, created_at DESC);

CREATE TABLE IF NOT EXISTS e2e_flow_run_steps (
  node_id        TEXT PRIMARY KEY,
  run_id         TEXT NOT NULL
                   REFERENCES e2e_flow_runs (node_id)
                   ON DELETE CASCADE ON UPDATE CASCADE,
  ordinal        INTEGER NOT NULL,
  kind           TEXT NOT NULL,
  name           TEXT NOT NULL,
  target         TEXT,
  delay_seconds  INTEGER NOT NULL DEFAULT 0,
  status         TEXT NOT NULL,
  duration_ms    INTEGER,
  error          TEXT,
  suite_run_id   TEXT
                   REFERENCES runs (node_id)
                   ON DELETE SET NULL ON UPDATE CASCADE,
  metadata       JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE UNIQUE INDEX IF NOT EXISTS e2e_flow_run_steps_order_idx
  ON e2e_flow_run_steps (run_id, ordinal);

CREATE INDEX IF NOT EXISTS e2e_flow_run_steps_status_idx
  ON e2e_flow_run_steps (run_id, status);
