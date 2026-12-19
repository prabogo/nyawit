CREATE TABLE IF NOT EXISTS run_signoffs (
  node_id          TEXT PRIMARY KEY,
  target_type      TEXT NOT NULL,
  target_id        TEXT NOT NULL,
  decision         TEXT NOT NULL,
  reviewer_sub     TEXT,
  reviewer_name    TEXT,
  reviewer_email   TEXT,
  comment          TEXT,
  evidence_digest  TEXT NOT NULL,
  policy_result    JSONB NOT NULL DEFAULT '{}'::jsonb,
  signature        TEXT,
  key_id           TEXT,
  supersedes_id    TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT run_signoffs_target_type_check
    CHECK (target_type IN ('run', 'flow_run', 'contract')),
  CONSTRAINT run_signoffs_decision_check
    CHECK (decision IN ('approved', 'rejected', 'needs_work'))
);

CREATE INDEX IF NOT EXISTS run_signoffs_target_idx
  ON run_signoffs (target_type, target_id, created_at DESC);

CREATE INDEX IF NOT EXISTS run_signoffs_created_idx
  ON run_signoffs (created_at DESC);

CREATE TABLE IF NOT EXISTS audit_events (
  node_id       TEXT PRIMARY KEY,
  actor_sub     TEXT,
  actor_name    TEXT,
  action        TEXT NOT NULL,
  subject_type  TEXT,
  subject_id    TEXT,
  detail        JSONB NOT NULL DEFAULT '{}'::jsonb,
  at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS audit_events_subject_idx
  ON audit_events (subject_type, subject_id, at DESC);

CREATE INDEX IF NOT EXISTS audit_events_at_idx
  ON audit_events (at DESC);

CREATE OR REPLACE FUNCTION nyawit_run_signoffs_append_only()
RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'run_signoffs is append-only';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS run_signoffs_no_update ON run_signoffs;
CREATE TRIGGER run_signoffs_no_update
  BEFORE UPDATE OR DELETE ON run_signoffs
  FOR EACH ROW EXECUTE FUNCTION nyawit_run_signoffs_append_only();

CREATE OR REPLACE FUNCTION nyawit_audit_events_append_only()
RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'audit_events is append-only';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS audit_events_no_update ON audit_events;
CREATE TRIGGER audit_events_no_update
  BEFORE UPDATE OR DELETE ON audit_events
  FOR EACH ROW EXECUTE FUNCTION nyawit_audit_events_append_only();

CREATE OR REPLACE FUNCTION nyawit_block_signed_run_delete()
RETURNS trigger AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM run_signoffs
    WHERE target_type = 'run' AND target_id = OLD.node_id
  ) THEN
    RAISE EXCEPTION 'run % has a sign-off and cannot be deleted', OLD.node_id;
  END IF;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS runs_block_signed_delete ON runs;
CREATE TRIGGER runs_block_signed_delete
  BEFORE DELETE ON runs
  FOR EACH ROW EXECUTE FUNCTION nyawit_block_signed_run_delete();
