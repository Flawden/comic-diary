-- Opaque provider identifiers: never parse VersionId as UUID or as a URL.
ALTER TABLE reader_pages ALTER COLUMN asset_key TYPE text USING asset_key::text;
ALTER TABLE reader_pages ALTER COLUMN version_id TYPE text USING version_id::text;
ALTER TABLE reader_pages ADD CONSTRAINT reader_object_key_length CHECK (asset_key IS NULL OR octet_length(asset_key) BETWEEN 1 AND 1024);
ALTER TABLE reader_pages ADD CONSTRAINT reader_version_length CHECK (version_id IS NULL OR octet_length(version_id) BETWEEN 1 AND 2048);
ALTER TABLE reader_progress ADD COLUMN event_window_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE reader_progress ADD COLUMN event_count integer NOT NULL DEFAULT 0 CHECK(event_count BETWEEN 0 AND 60);
CREATE INDEX reader_receipt_pruning ON reader_event_receipts(user_id,edition_id,created_at DESC,event_id DESC);
