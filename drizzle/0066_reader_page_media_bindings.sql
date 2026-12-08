-- Frozen provider-backed page variants only. No backfill or runtime cutover.
CREATE TABLE reader_page_media_bindings (
 page_id uuid NOT NULL,
 edition_id uuid NOT NULL,
 variant text NOT NULL CHECK(variant IN ('FULL','THUMB')),
 content_id uuid NOT NULL REFERENCES media_active_placements(content_id),
 origin_placement_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(page_id,variant),
 FOREIGN KEY(edition_id,page_id) REFERENCES reader_pages(edition_id,id),
 FOREIGN KEY(content_id,origin_placement_id) REFERENCES media_placements(content_id,id)
);
--> statement-breakpoint
CREATE INDEX reader_page_media_bindings_content_idx ON reader_page_media_bindings(content_id);
--> statement-breakpoint
-- A frozen edition cannot return to DRAFT, even if a caller bypasses the
-- service. This closes a state regression path to modifying frozen pages.
CREATE FUNCTION reader_binding_no_thaw() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF OLD.state <> 'DRAFT' AND NEW.state = 'DRAFT' THEN
  RAISE EXCEPTION 'frozen reader edition cannot return to draft' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER reader_binding_no_thaw BEFORE UPDATE OF state ON reader_editions FOR EACH ROW EXECUTE FUNCTION reader_binding_no_thaw();
--> statement-breakpoint
CREATE FUNCTION reader_page_media_binding_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE page record; origin media_placements%ROWTYPE;
BEGIN
 -- Lock both historical rows until binding commit; the composite FK also
 -- prevents reparenting a bound page into another edition.
 SELECT p.*,e.state AS edition_state INTO page FROM reader_pages p
 JOIN reader_editions e ON e.id=p.edition_id
 WHERE p.id=NEW.page_id AND e.id=NEW.edition_id FOR SHARE OF p,e;
 IF NOT FOUND OR page.status <> 'READY' OR page.edition_state NOT IN ('PUBLISHED','RETIRED') OR page.storage_id IS NULL THEN
  RAISE EXCEPTION 'binding requires frozen provider-backed ready page' USING ERRCODE='23514';
 END IF;
 SELECT * INTO origin FROM media_placements WHERE id=NEW.origin_placement_id AND content_id=NEW.content_id;
 IF NOT FOUND OR origin.storage_id IS DISTINCT FROM page.storage_id THEN
  RAISE EXCEPTION 'binding requires matching verified source' USING ERRCODE='23514';
 END IF;
 IF NEW.variant = 'FULL' THEN
  IF origin.object_key IS DISTINCT FROM page.asset_key OR origin.version_id IS DISTINCT FROM page.version_id OR
     origin.sha256 IS DISTINCT FROM page.sha256 OR origin.bytes IS DISTINCT FROM page.bytes OR origin.mime IS DISTINCT FROM page.mime THEN
   RAISE EXCEPTION 'full binding source mismatch' USING ERRCODE='23514';
  END IF;
 ELSIF NEW.variant = 'THUMB' THEN
  IF page.thumbnail_key IS NULL OR origin.object_key IS DISTINCT FROM page.thumbnail_key OR
     origin.version_id IS DISTINCT FROM page.thumbnail_version_id OR origin.sha256 IS DISTINCT FROM page.thumbnail_sha256 OR
     origin.bytes IS DISTINCT FROM page.thumbnail_bytes OR origin.mime IS DISTINCT FROM 'image/webp' THEN
   RAISE EXCEPTION 'thumbnail binding source mismatch' USING ERRCODE='23514';
  END IF;
 ELSE
  RAISE EXCEPTION 'unknown binding variant' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER reader_page_media_binding_guard BEFORE INSERT ON reader_page_media_bindings FOR EACH ROW EXECUTE FUNCTION reader_page_media_binding_guard();
--> statement-breakpoint
CREATE TRIGGER reader_page_media_bindings_immutable BEFORE UPDATE OR DELETE ON reader_page_media_bindings FOR EACH ROW EXECUTE FUNCTION media_placement_immutable();
