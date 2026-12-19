CREATE TABLE IF NOT EXISTS assets (
  node_id       TEXT PRIMARY KEY,
  name          TEXT NOT NULL,
  file_name     TEXT NOT NULL,
  content_type  TEXT NOT NULL DEFAULT 'application/octet-stream',
  byte_size     INTEGER NOT NULL DEFAULT 0,
  sha256        TEXT NOT NULL,
  storage_path  TEXT NOT NULL,
  created_by    TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS assets_created_idx ON assets (created_at DESC);
CREATE INDEX IF NOT EXISTS assets_sha_idx ON assets (sha256);

CREATE TABLE IF NOT EXISTS spec_assets (
  spec_id   TEXT NOT NULL
              REFERENCES specs (node_id)
              ON DELETE CASCADE ON UPDATE CASCADE,
  asset_id  TEXT NOT NULL
              REFERENCES assets (node_id)
              ON DELETE RESTRICT ON UPDATE CASCADE,
  PRIMARY KEY (spec_id, asset_id)
);

CREATE INDEX IF NOT EXISTS spec_assets_asset_idx ON spec_assets (asset_id);
