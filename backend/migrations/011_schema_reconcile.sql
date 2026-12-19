ALTER TABLE suites
  ADD COLUMN IF NOT EXISTS env_by_environment JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE suites
  ADD COLUMN IF NOT EXISTS base_url_by_environment JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE suites
  ALTER COLUMN spec_pattern SET DEFAULT 'e2e/**/*.spec.ts';

ALTER TABLE specs
  ADD COLUMN IF NOT EXISTS env_by_environment JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE specs
  ADD COLUMN IF NOT EXISTS stage TEXT NOT NULL DEFAULT 'green';
ALTER TABLE specs
  ADD COLUMN IF NOT EXISTS quarantined BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE specs
  ADD COLUMN IF NOT EXISTS quarantine_reason TEXT;
ALTER TABLE specs
  ADD COLUMN IF NOT EXISTS quarantined_by TEXT;
ALTER TABLE specs
  ADD COLUMN IF NOT EXISTS quarantined_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS specs_quarantined_idx
  ON specs (quarantined)
  WHERE quarantined;

ALTER TABLE runs
  ADD COLUMN IF NOT EXISTS environment TEXT NOT NULL DEFAULT 'dev';
ALTER TABLE runs
  ADD COLUMN IF NOT EXISTS stage TEXT NOT NULL DEFAULT 'green';
ALTER TABLE runs
  ADD COLUMN IF NOT EXISTS spec_version INTEGER;
ALTER TABLE runs
  ADD COLUMN IF NOT EXISTS playwright_version TEXT;
ALTER TABLE runs
  ADD COLUMN IF NOT EXISTS evidence_digest TEXT;
ALTER TABLE runs
  ADD COLUMN IF NOT EXISTS evidence_signature TEXT;
ALTER TABLE runs
  ADD COLUMN IF NOT EXISTS evidence_key_id TEXT;
ALTER TABLE runs
  ADD COLUMN IF NOT EXISTS evidence_frozen_at TIMESTAMPTZ;
ALTER TABLE runs
  ADD COLUMN IF NOT EXISTS retain_until TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS runs_evidence_digest_idx
  ON runs (evidence_digest);

ALTER TABLE run_tests
  ADD COLUMN IF NOT EXISTS console JSONB NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE run_screenshots
  ADD COLUMN IF NOT EXISTS sha256 TEXT;
ALTER TABLE run_screenshots
  ADD COLUMN IF NOT EXISTS storage_path TEXT;
ALTER TABLE run_screenshots
  ALTER COLUMN data DROP NOT NULL;

CREATE INDEX IF NOT EXISTS run_screenshots_sha_idx
  ON run_screenshots (sha256);

CREATE INDEX IF NOT EXISTS run_screenshots_storage_idx
  ON run_screenshots (storage_path)
  WHERE storage_path IS NOT NULL;

ALTER TABLE e2e_flows
  ADD COLUMN IF NOT EXISTS env_by_environment JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE e2e_flows
  ADD COLUMN IF NOT EXISTS stage TEXT NOT NULL DEFAULT 'green';

ALTER TABLE e2e_flow_steps
  ADD COLUMN IF NOT EXISTS delay_seconds INTEGER NOT NULL DEFAULT 1;

ALTER TABLE e2e_flow_runs
  ADD COLUMN IF NOT EXISTS environment TEXT NOT NULL DEFAULT 'dev';
ALTER TABLE e2e_flow_runs
  ADD COLUMN IF NOT EXISTS stage TEXT NOT NULL DEFAULT 'green';

ALTER TABLE e2e_flow_run_steps
  ADD COLUMN IF NOT EXISTS delay_seconds INTEGER NOT NULL DEFAULT 0;
ALTER TABLE e2e_flow_run_steps
  ADD COLUMN IF NOT EXISTS metadata JSONB NOT NULL DEFAULT '{}'::jsonb;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'e2e_flows'
      AND column_name = 'delay_seconds'
  ) THEN
    UPDATE e2e_flow_steps AS step
    SET delay_seconds = CASE
      WHEN step.ordinal = 0 THEN 0
      ELSE flow.delay_seconds
    END
    FROM e2e_flows AS flow
    WHERE step.flow_id = flow.node_id;
  END IF;
END $$;

ALTER TABLE e2e_flows
  DROP COLUMN IF EXISTS delay_seconds;

CREATE UNIQUE INDEX IF NOT EXISTS e2e_flows_key_idx
  ON e2e_flows (lower(key));
CREATE UNIQUE INDEX IF NOT EXISTS e2e_flow_steps_order_idx
  ON e2e_flow_steps (flow_id, ordinal);
CREATE INDEX IF NOT EXISTS e2e_flow_steps_spec_idx
  ON e2e_flow_steps (spec_id);
CREATE INDEX IF NOT EXISTS e2e_flow_runs_flow_idx
  ON e2e_flow_runs (flow_id, created_at DESC);
CREATE INDEX IF NOT EXISTS e2e_flow_runs_status_idx
  ON e2e_flow_runs (status, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS e2e_flow_run_steps_order_idx
  ON e2e_flow_run_steps (run_id, ordinal);
CREATE INDEX IF NOT EXISTS e2e_flow_run_steps_status_idx
  ON e2e_flow_run_steps (run_id, status);
