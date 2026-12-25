-- Strip the legacy Cypress `cy` prefix from persisted node ids. Foreign keys
-- on specs.node_id, spec_versions.node_id and run_tests.node_id cascade the
-- rename to dependent rows.

UPDATE specs
SET node_id = 'spec_' || substr(node_id, 8)
WHERE node_id LIKE 'cyspec_%';

UPDATE spec_versions
SET node_id = 'specver_' || substr(node_id, 11)
WHERE node_id LIKE 'cyspecver_%';

UPDATE run_tests
SET node_id = 'test_' || substr(node_id, 8)
WHERE node_id LIKE 'cytest_%';

UPDATE contract_evaluations
SET spec_id = 'spec_' || substr(spec_id, 8)
WHERE spec_id LIKE 'cyspec_%';

UPDATE contracts
SET subject = replace(subject, 'spec:cyspec_', 'spec:spec_')
WHERE subject LIKE 'spec:cyspec_%';
