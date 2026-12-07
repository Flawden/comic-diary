-- Optional until remote upload/publication is implemented. No historical rewrites.
ALTER TABLE reader_pages ADD COLUMN thumbnail_key text,
 ADD COLUMN thumbnail_version_id text, ADD COLUMN thumbnail_sha256 text,
 ADD COLUMN thumbnail_bytes integer;
--> statement-breakpoint
ALTER TABLE reader_pages ADD CONSTRAINT reader_thumbnail_locator CHECK (
 (thumbnail_key IS NULL AND thumbnail_version_id IS NULL AND thumbnail_sha256 IS NULL AND thumbnail_bytes IS NULL)
 OR
 (storage_id IS NOT NULL AND status = 'READY'
  AND thumbnail_key IS NOT NULL AND thumbnail_key LIKE 'reader-thumbnails/%'
  AND octet_length(thumbnail_key) <= 512
  AND thumbnail_key ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,127}(/[A-Za-z0-9][A-Za-z0-9._-]{0,127})*$'
  AND thumbnail_version_id IS NOT NULL AND length(thumbnail_version_id) BETWEEN 1 AND 2048
  AND thumbnail_version_id <> 'null' AND thumbnail_version_id !~ '[[:cntrl:]]'
  AND thumbnail_sha256 IS NOT NULL AND thumbnail_sha256 ~ '^[a-f0-9]{64}$'
  AND thumbnail_bytes IS NOT NULL AND thumbnail_bytes BETWEEN 1 AND 262144)
);
