-- NULL retains the exact legacy local-test / staging-fixture contract.
-- No UPDATE of frozen pages or rehash of published manifests is necessary.
ALTER TABLE reader_pages ADD COLUMN storage_id text;
--> statement-breakpoint
-- Reserve a distinct namespace for new provider-backed objects. In particular,
-- an old clone writer omitting storage_id must fail rather than misroute bytes.
ALTER TABLE reader_pages ADD CONSTRAINT reader_storage_locator CHECK (
 (storage_id IS NULL AND (asset_key IS NULL OR asset_key NOT LIKE 'reader-objects/%'))
 OR
 (storage_id IS NOT NULL AND storage_id ~ '^[a-z][a-z0-9-]{0,62}$'
  AND storage_id <> 'reader-local-test-db' AND status = 'READY'
  AND asset_key IS NOT NULL AND asset_key LIKE 'reader-objects/%'
  AND octet_length(asset_key) <= 512
  AND asset_key ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,127}(/[A-Za-z0-9][A-Za-z0-9._-]{0,127})*$'
  AND version_id IS NOT NULL AND version_id <> 'null')
);
