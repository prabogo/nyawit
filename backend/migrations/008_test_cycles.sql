CREATE TABLE IF NOT EXISTS test_cycles (
  node_id         TEXT PRIMARY KEY,
  spec_id         TEXT NOT NULL
                    REFERENCES specs (node_id)
                    ON DELETE CASCADE ON UPDATE CASCADE,
  spec_version    INTEGER,
  status          TEXT NOT NULL DEFAULT 'red_expected',
  red_run_id      TEXT REFERENCES runs (node_id) ON DELETE SET NULL,
  green_run_id    TEXT REFERENCES runs (node_id) ON DELETE SET NULL,
  refactor_run_id TEXT REFERENCES runs (node_id) ON DELETE SET NULL,
  created_by      TEXT,
  metadata        JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at    TIMESTAMPTZ,
  abandoned_at    TIMESTAMPTZ,
  CONSTRAINT test_cycles_status_check
    CHECK (status IN (
      'red_expected', 'green_expected', 'refactor_expected',
      'complete', 'stale', 'abandoned'
    ))
);

CREATE INDEX IF NOT EXISTS test_cycles_spec_idx
  ON test_cycles (spec_id, created_at DESC);

CREATE INDEX IF NOT EXISTS test_cycles_status_idx
  ON test_cycles (status, created_at DESC);

ALTER TABLE runs ADD COLUMN IF NOT EXISTS cycle_id TEXT
  REFERENCES test_cycles (node_id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS runs_cycle_idx
  ON runs (cycle_id);
