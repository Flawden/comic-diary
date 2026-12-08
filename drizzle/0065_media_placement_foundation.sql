-- Additive, empty foundation. No reader rows/manifests are rewritten; no
-- runtime consumer is enabled. Verification is a trusted worker obligation,
-- not a claim that PostgreSQL can inspect bytes in a storage provider.
CREATE TABLE media_contents (
 id uuid PRIMARY KEY,
 sha256 text NOT NULL CHECK(sha256 ~ '^[0-9a-f]{64}$'),
 bytes integer NOT NULL CHECK(bytes BETWEEN 1 AND 12582912),
 mime text NOT NULL CHECK(mime IN ('image/jpeg','image/png','image/webp')),
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(id,sha256,bytes,mime)
);
--> statement-breakpoint
CREATE TABLE media_placements (
 id uuid PRIMARY KEY,
 content_id uuid NOT NULL,
 storage_id text NOT NULL CHECK(storage_id ~ '^[a-z][a-z0-9-]{0,62}$' AND storage_id <> 'reader-local-test-db'),
 object_key text NOT NULL CHECK(octet_length(object_key) BETWEEN 1 AND 512 AND object_key ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,127}(/[A-Za-z0-9][A-Za-z0-9._-]{0,127})*$'),
 version_id text NOT NULL CHECK(octet_length(version_id) BETWEEN 1 AND 2048 AND version_id <> 'null' AND version_id !~ '[[:cntrl:]]'),
 sha256 text NOT NULL,
 bytes integer NOT NULL,
 mime text NOT NULL,
 verified_at timestamptz NOT NULL,
 verification_id uuid NOT NULL UNIQUE,
 UNIQUE(content_id,id),
 UNIQUE(storage_id,object_key,version_id),
 FOREIGN KEY(content_id,sha256,bytes,mime) REFERENCES media_contents(id,sha256,bytes,mime)
);
--> statement-breakpoint
CREATE TABLE media_active_placements (
 content_id uuid PRIMARY KEY REFERENCES media_contents(id),
 placement_id uuid NOT NULL,
 revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
 FOREIGN KEY(content_id,placement_id) REFERENCES media_placements(content_id,id)
);
--> statement-breakpoint
-- Only fully verified copies belong in media_placements. In-progress copies
-- will live in a separate upload/migration journal. No physical cleanup yet.
CREATE FUNCTION media_placement_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 RAISE EXCEPTION 'immutable media content or placement' USING ERRCODE='23514';
END $$;
--> statement-breakpoint
CREATE TRIGGER media_contents_immutable BEFORE UPDATE OR DELETE ON media_contents FOR EACH ROW EXECUTE FUNCTION media_placement_immutable();
--> statement-breakpoint
CREATE TRIGGER media_placements_immutable BEFORE UPDATE OR DELETE ON media_placements FOR EACH ROW EXECUTE FUNCTION media_placement_immutable();
--> statement-breakpoint
CREATE FUNCTION media_active_placement_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN
  RAISE EXCEPTION 'active placement deletion forbidden' USING ERRCODE='23514';
 ELSIF TG_OP='INSERT' THEN
  IF NEW.revision<>1 THEN RAISE EXCEPTION 'invalid initial placement revision' USING ERRCODE='23514'; END IF;
 ELSE
  IF NEW.content_id<>OLD.content_id OR NEW.placement_id=OLD.placement_id OR NEW.revision::bigint<>OLD.revision::bigint+1 THEN
   RAISE EXCEPTION 'invalid active placement transition' USING ERRCODE='23514';
  END IF;
 END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER media_active_placement_guard BEFORE INSERT OR UPDATE OR DELETE ON media_active_placements FOR EACH ROW EXECUTE FUNCTION media_active_placement_guard();
