CREATE TABLE IF NOT EXISTS contracts (
  node_id          TEXT PRIMARY KEY,
  kind             TEXT NOT NULL
                     CHECK (kind IN ('ui-mockup','api-schema','graphql-schema')),
  subject          TEXT NOT NULL,
  schema_version   TEXT NOT NULL DEFAULT 'nyawit.contract/v1',
  digest           TEXT NOT NULL,
  artifact_ref     TEXT NOT NULL,
  artifact         JSONB NOT NULL,
  status           TEXT NOT NULL DEFAULT 'draft'
                     CHECK (status IN ('draft','in_review','approved','rejected','stale')),
  provenance       TEXT NOT NULL DEFAULT 'authored'
                     CHECK (provenance IN ('authored','derived','imported')),
  source_run_id    TEXT,
  supersedes_id    TEXT,
  created_by       TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  approved_digest  TEXT,
  approved_at      TIMESTAMPTZ,
  approved_by      TEXT
);

CREATE INDEX IF NOT EXISTS contracts_subject_idx
  ON contracts (subject, created_at DESC);

CREATE INDEX IF NOT EXISTS contracts_status_idx
  ON contracts (status, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS contracts_one_approved
  ON contracts (subject, kind)
  WHERE status = 'approved';

CREATE TABLE IF NOT EXISTS contract_shots (
  node_id     TEXT PRIMARY KEY,
  contract_id TEXT NOT NULL REFERENCES contracts (node_id) ON DELETE CASCADE,
  path        TEXT NOT NULL,
  viewport    TEXT NOT NULL,
  sha256      TEXT NOT NULL,
  byte_size   INTEGER NOT NULL DEFAULT 0,
  captured_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS contract_shots_contract_idx
  ON contract_shots (contract_id, path, viewport);

CREATE TABLE IF NOT EXISTS contract_evaluations (
  node_id         TEXT PRIMARY KEY,
  contract_id     TEXT NOT NULL REFERENCES contracts (node_id) ON DELETE CASCADE,
  run_id          TEXT REFERENCES runs (node_id) ON DELETE CASCADE,
  spec_id         TEXT,
  verdict         TEXT NOT NULL
                    CHECK (verdict IN (
                      'met','contract_missing','contract_stale',
                      'contract_violation','drifted','rehearsal'
                    )),
  violations      JSONB NOT NULL DEFAULT '[]'::jsonb,
  artifact_digest TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS contract_evaluations_run_idx
  ON contract_evaluations (run_id, created_at DESC);

CREATE INDEX IF NOT EXISTS contract_evaluations_contract_idx
  ON contract_evaluations (contract_id, created_at DESC);

ALTER TABLE run_signoffs
  DROP CONSTRAINT IF EXISTS run_signoffs_target_type_check;

ALTER TABLE run_signoffs
  ADD CONSTRAINT run_signoffs_target_type_check
  CHECK (target_type IN ('run', 'flow_run', 'contract'));
