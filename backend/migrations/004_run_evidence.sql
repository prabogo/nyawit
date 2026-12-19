CREATE TABLE IF NOT EXISTS run_screenshots (
  node_id       TEXT PRIMARY KEY,
  run_id        TEXT NOT NULL
                  REFERENCES runs (node_id)
                  ON DELETE CASCADE ON UPDATE CASCADE,
  run_test_id   TEXT
                  REFERENCES run_tests (node_id)
                  ON DELETE CASCADE ON UPDATE CASCADE,
  ordinal       INTEGER NOT NULL,
  phase         TEXT NOT NULL DEFAULT 'step',
  command       TEXT,
  title         TEXT,
  title_path    TEXT,
  content_type  TEXT NOT NULL DEFAULT 'image/png',
  width         INTEGER,
  height        INTEGER,
  byte_size     INTEGER NOT NULL DEFAULT 0,
  sha256        TEXT,
  storage_path  TEXT,
  data          TEXT,
  captured_at   TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE run_screenshots ADD COLUMN IF NOT EXISTS sha256 TEXT;
ALTER TABLE run_screenshots ADD COLUMN IF NOT EXISTS storage_path TEXT;
ALTER TABLE run_screenshots ALTER COLUMN data DROP NOT NULL;

CREATE INDEX IF NOT EXISTS run_screenshots_run_idx
  ON run_screenshots (run_id, ordinal);

CREATE INDEX IF NOT EXISTS run_screenshots_test_idx
  ON run_screenshots (run_test_id, ordinal);

CREATE INDEX IF NOT EXISTS run_screenshots_sha_idx
  ON run_screenshots (sha256);

CREATE INDEX IF NOT EXISTS run_screenshots_storage_idx
  ON run_screenshots (storage_path)
  WHERE storage_path IS NOT NULL;

CREATE TABLE IF NOT EXISTS run_traces (
  node_id       TEXT PRIMARY KEY,
  run_id        TEXT NOT NULL
                  REFERENCES runs (node_id)
                  ON DELETE CASCADE ON UPDATE CASCADE,
  run_test_id   TEXT
                  REFERENCES run_tests (node_id)
                  ON DELETE CASCADE ON UPDATE CASCADE,
  ordinal       INTEGER NOT NULL,
  title         TEXT,
  title_path    TEXT,
  file_name     TEXT NOT NULL DEFAULT 'trace.zip',
  content_type  TEXT NOT NULL DEFAULT 'application/zip',
  byte_size     INTEGER NOT NULL DEFAULT 0,
  sha256        TEXT,
  data          TEXT NOT NULL,
  captured_at   TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS run_traces_run_idx
  ON run_traces (run_id, ordinal);

CREATE INDEX IF NOT EXISTS run_traces_test_idx
  ON run_traces (run_test_id, ordinal);
