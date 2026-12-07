ALTER TABLE chapters ADD CONSTRAINT chapters_reader_identity UNIQUE(comic_id,id);
ALTER TABLE reader_editions ADD COLUMN chapter_id integer;
ALTER TABLE reader_editions ADD COLUMN legacy_page_map jsonb;
ALTER TABLE reader_editions ADD CONSTRAINT reader_subject_chapter_fk FOREIGN KEY(comic_id,chapter_id) REFERENCES chapters(comic_id,id);
ALTER TABLE reader_editions ADD CONSTRAINT reader_subject_identity UNIQUE(comic_id,chapter_id,id);
ALTER TABLE chapters ADD COLUMN published_reader_edition_id uuid;
ALTER TABLE chapters ADD CONSTRAINT chapter_reader_pointer_fk FOREIGN KEY(comic_id,id,published_reader_edition_id) REFERENCES reader_editions(comic_id,chapter_id,id);
CREATE INDEX reader_editions_subject ON reader_editions(comic_id,chapter_id,created_at DESC);
ALTER TABLE reader_pages ADD COLUMN logical_page_id uuid NOT NULL DEFAULT gen_random_uuid();
ALTER TABLE reader_pages ADD CONSTRAINT reader_logical_page_unique UNIQUE(edition_id,logical_page_id);
ALTER TABLE reader_cursors ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE reader_progress ADD COLUMN baseline_revision bigint DEFAULT 0;
ALTER TABLE reader_progress ADD COLUMN baseline_origin text NOT NULL DEFAULT 'V1_OBSERVED' CHECK(baseline_origin IN ('OBSERVED','LEGACY_DECLARED','V1_OBSERVED'));
--> statement-breakpoint
CREATE FUNCTION reader_subject_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_TABLE_NAME='reader_editions' THEN
  IF TG_OP='UPDATE' AND (OLD.comic_id IS DISTINCT FROM NEW.comic_id OR OLD.chapter_id IS DISTINCT FROM NEW.chapter_id) THEN RAISE EXCEPTION 'immutable reader subject'; END IF;
  IF NEW.chapter_id IS NULL THEN
   IF NOT EXISTS(SELECT 1 FROM comic_reading_settings WHERE comic_id=NEW.comic_id AND mode='WHOLE') THEN RAISE EXCEPTION 'whole reader requires whole subject'; END IF;
  ELSIF EXISTS(SELECT 1 FROM comic_reading_settings WHERE comic_id=NEW.comic_id AND mode='WHOLE') THEN RAISE EXCEPTION 'whole subject cannot have chapter editions'; END IF;
 ELSE
  IF NEW.published_reader_edition_id IS NOT NULL AND NOT EXISTS(
   SELECT 1 FROM reader_editions e WHERE e.id=NEW.published_reader_edition_id AND e.comic_id=NEW.comic_id AND e.state='PUBLISHED'
    AND ((TG_TABLE_NAME='chapters' AND e.chapter_id=NEW.id) OR (TG_TABLE_NAME='comic_reading_settings' AND e.chapter_id IS NULL))
  ) THEN RAISE EXCEPTION 'invalid reader publication subject'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER reader_edition_subject BEFORE INSERT OR UPDATE ON reader_editions FOR EACH ROW EXECUTE FUNCTION reader_subject_guard();
CREATE TRIGGER reader_chapter_pointer BEFORE INSERT OR UPDATE OF published_reader_edition_id ON chapters FOR EACH ROW EXECUTE FUNCTION reader_subject_guard();
--> statement-breakpoint
-- Separate functions avoid referencing a non-existent NEW.id on settings rows.
CREATE FUNCTION reader_whole_pointer_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.published_reader_edition_id IS NOT NULL AND (NEW.mode<>'WHOLE' OR NOT EXISTS(SELECT 1 FROM reader_editions e WHERE e.id=NEW.published_reader_edition_id AND e.comic_id=NEW.comic_id AND e.chapter_id IS NULL AND e.state='PUBLISHED')) THEN RAISE EXCEPTION 'invalid whole reader publication'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER reader_whole_pointer BEFORE INSERT OR UPDATE OF published_reader_edition_id,mode ON comic_reading_settings FOR EACH ROW EXECUTE FUNCTION reader_whole_pointer_guard();
--> statement-breakpoint
CREATE TABLE reader_canonical_revisions(
 user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 comic_id integer NOT NULL REFERENCES comics(id) ON DELETE CASCADE,
 revision bigint NOT NULL DEFAULT 0 CHECK(revision>=0),
 PRIMARY KEY(user_id,comic_id)
);
CREATE FUNCTION reader_canonical_changed() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE u integer; b integer;
BEGIN
 IF TG_TABLE_NAME='user_chapter_reads' THEN
  IF TG_OP='UPDATE' AND NEW.read_at IS NOT DISTINCT FROM OLD.read_at AND NEW.user_id=OLD.user_id AND NEW.chapter_id=OLD.chapter_id THEN RETURN NEW; END IF;
  u=COALESCE(NEW.user_id,OLD.user_id); SELECT comic_id INTO b FROM chapters WHERE id=COALESCE(NEW.chapter_id,OLD.chapter_id);
 ELSIF TG_TABLE_NAME='user_comics' THEN
  IF TG_OP='UPDATE' AND NEW.in_library IS NOT DISTINCT FROM OLD.in_library AND NEW.current_chapter IS NOT DISTINCT FROM OLD.current_chapter THEN RETURN NEW; END IF;
  u=COALESCE(NEW.user_id,OLD.user_id);b=COALESCE(NEW.comic_id,OLD.comic_id);
 ELSE
  IF TG_OP='UPDATE' AND NEW.pages IS NOT DISTINCT FROM OLD.pages AND NEW.revision IS NOT DISTINCT FROM OLD.revision THEN RETURN NEW; END IF;
  u=COALESCE(NEW.user_id,OLD.user_id);b=COALESCE(NEW.comic_id,OLD.comic_id);
 END IF;
 IF b IS NOT NULL AND EXISTS(SELECT 1 FROM users WHERE id=u) AND EXISTS(SELECT 1 FROM comics WHERE id=b) THEN
  INSERT INTO reader_canonical_revisions(user_id,comic_id,revision) VALUES(u,b,1) ON CONFLICT(user_id,comic_id) DO UPDATE SET revision=reader_canonical_revisions.revision+1;
  IF current_setting('reader.writer',true) IS DISTINCT FROM 'v2' THEN
   UPDATE reader_progress p SET baseline_revision=NULL,revision=p.revision+1 WHERE p.user_id=u AND EXISTS(SELECT 1 FROM reader_editions e WHERE e.id=p.edition_id AND e.comic_id=b);
  END IF;
 END IF;
 RETURN COALESCE(NEW,OLD);
END $$;
CREATE TRIGGER reader_track_whole AFTER INSERT OR UPDATE OR DELETE ON whole_comic_progress FOR EACH ROW EXECUTE FUNCTION reader_canonical_changed();
CREATE TRIGGER reader_track_chapter AFTER INSERT OR UPDATE OR DELETE ON user_chapter_reads FOR EACH ROW EXECUTE FUNCTION reader_canonical_changed();
CREATE TRIGGER reader_track_library AFTER INSERT OR UPDATE OR DELETE ON user_comics FOR EACH ROW EXECUTE FUNCTION reader_canonical_changed();
--> statement-breakpoint
-- Old reader builds cannot silently stamp their page-only state as canonical V2.
CREATE FUNCTION reader_external_progress() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF current_setting('reader.writer',true) IS DISTINCT FROM 'v2' THEN NEW.baseline_revision=NULL; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER reader_old_writer BEFORE INSERT OR UPDATE OF completed,revision ON reader_progress FOR EACH ROW EXECUTE FUNCTION reader_external_progress();
