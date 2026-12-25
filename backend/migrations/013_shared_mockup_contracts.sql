-- UI mockup contracts are shared by bundle digest: several specs can point at
-- one approved mockup. Existing per-spec rows are merged into one row per
-- digest and linked to their specs through contract_specs.

CREATE TABLE IF NOT EXISTS contract_specs (
  node_id     TEXT PRIMARY KEY,
  contract_id TEXT NOT NULL REFERENCES contracts (node_id) ON DELETE CASCADE,
  spec_id     TEXT NOT NULL REFERENCES specs (node_id) ON DELETE CASCADE,
  route       TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (spec_id, route)
);

CREATE INDEX IF NOT EXISTS contract_specs_contract_idx
  ON contract_specs (contract_id);

CREATE INDEX IF NOT EXISTS contract_specs_spec_idx
  ON contract_specs (spec_id, route);

CREATE TEMP TABLE _contract_merge AS
SELECT
  node_id,
  digest,
  first_value(node_id) OVER w AS keep_id,
  row_number() OVER w AS rn
FROM contracts
WHERE kind = 'ui-mockup'
WINDOW w AS (
  PARTITION BY digest
  ORDER BY CASE status
             WHEN 'approved' THEN 0
             WHEN 'in_review' THEN 1
             WHEN 'draft' THEN 2
             WHEN 'rejected' THEN 3
             ELSE 4
           END,
           created_at DESC,
           node_id
);

INSERT INTO contract_specs (node_id, contract_id, spec_id, route)
SELECT
  'cspec_' || md5(c.node_id || ':' || c.subject),
  m.keep_id,
  split_part(c.subject, ':', 2),
  substring(substr(c.subject, 6) from position(':' in substr(c.subject, 6)) + 1)
FROM contracts c
JOIN _contract_merge m ON m.node_id = c.node_id
JOIN specs s ON s.node_id = split_part(c.subject, ':', 2)
WHERE c.kind = 'ui-mockup'
  AND c.subject LIKE 'spec:%'
  AND position(':' in substr(c.subject, 6)) > 0
  AND substring(substr(c.subject, 6) from position(':' in substr(c.subject, 6)) + 1) <> ''
ORDER BY c.created_at ASC
ON CONFLICT (spec_id, route) DO UPDATE SET contract_id = EXCLUDED.contract_id;

UPDATE contract_evaluations e
SET contract_id = m.keep_id
FROM _contract_merge m
WHERE e.contract_id = m.node_id AND m.node_id <> m.keep_id;

UPDATE contract_shots s
SET contract_id = m.keep_id
FROM _contract_merge m
WHERE s.contract_id = m.node_id AND m.node_id <> m.keep_id;

UPDATE run_signoffs r
SET target_id = m.keep_id
FROM _contract_merge m
WHERE r.target_type = 'contract'
  AND r.target_id = m.node_id
  AND m.node_id <> m.keep_id;

UPDATE contracts c
SET supersedes_id = m.keep_id
FROM _contract_merge m
WHERE c.supersedes_id = m.node_id
  AND m.node_id <> m.keep_id
  AND c.node_id <> m.keep_id;

UPDATE contracts c
SET supersedes_id = NULL
FROM _contract_merge m
WHERE c.node_id = m.keep_id
  AND m.node_id <> m.keep_id
  AND c.supersedes_id = m.node_id;

UPDATE contracts c
SET subject = 'mockup:' || c.digest
FROM _contract_merge m
WHERE c.node_id = m.keep_id
  AND c.kind = 'ui-mockup';

DELETE FROM contracts c
USING _contract_merge m
WHERE c.node_id = m.node_id
  AND m.node_id <> m.keep_id;

DROP TABLE _contract_merge;
