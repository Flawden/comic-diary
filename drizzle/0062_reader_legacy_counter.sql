-- Retain an old aggregate counter without inventing identities for its chapters.
ALTER TABLE user_comics ADD COLUMN reader_legacy_chapter_counter integer CHECK(reader_legacy_chapter_counter>=0);
UPDATE user_comics u SET reader_legacy_chapter_counter=u.current_chapter
 WHERE u.current_chapter>0 AND NOT EXISTS(SELECT 1 FROM user_chapter_reads r JOIN chapters h ON h.id=r.chapter_id WHERE r.user_id=u.user_id AND h.comic_id=u.comic_id);
--> statement-breakpoint
CREATE FUNCTION reader_keep_legacy_counter() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE known integer;
BEGIN
 IF current_setting('reader.writer',true) IS DISTINCT FROM 'v2' THEN
  SELECT count(*) INTO known FROM user_chapter_reads r JOIN chapters h ON h.id=r.chapter_id WHERE r.user_id=NEW.user_id AND h.comic_id=NEW.comic_id AND h.kind='MAIN' AND h.status='RELEASED';
  IF NEW.current_chapter>known THEN NEW.reader_legacy_chapter_counter=NEW.current_chapter;
  ELSE NEW.reader_legacy_chapter_counter=NULL; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER reader_keep_legacy_counter BEFORE INSERT OR UPDATE OF current_chapter ON user_comics FOR EACH ROW EXECUTE FUNCTION reader_keep_legacy_counter();
